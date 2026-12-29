const fs = require('fs');
const path = require('path');
const { estimateCost } = require('../pricing');
const { validCount, addTokens } = require('./token-counts');
const { PendingCalls } = require('./pending-calls');

// Streaming updates may repeat usage or replace only some counters. Keep the
// last valid value of each field, including explicit zeroes.
function updateUsage(snapshot, usage) {
  if (validCount(usage.input_tokens)) snapshot.input = usage.input_tokens;
  if (validCount(usage.output_tokens)) snapshot.output = usage.output_tokens;
  if (validCount(usage.cache_read_input_tokens)) snapshot.cacheRead = usage.cache_read_input_tokens;

  // A total and its TTL breakdown can appear together. Never add them twice.
  const creation = usage.cache_creation_input_tokens;
  for (const split of [creation, usage.cache_creation]) {
    const short = split?.ephemeral_5m_input_tokens;
    const long = split?.ephemeral_1h_input_tokens;
    if (!validCount(short) && !validCount(long)) continue;
    const shortWrite = validCount(short) ? short : snapshot.shortWrite ?? 0;
    const longWrite = validCount(long) ? long : snapshot.longWrite ?? 0;
    if (!validCount(shortWrite + longWrite)) continue;
    // A matching breakdown is useful if a later event updates just one TTL.
    if (validCount(creation) && creation !== shortWrite + longWrite) continue;
    snapshot.shortWrite = shortWrite;
    snapshot.longWrite = longWrite;
    snapshot.cacheWrite = shortWrite + longWrite;
    return;
  }
  if (validCount(creation) && creation !== snapshot.cacheWrite) {
    // A changed total without a matching breakdown supersedes both buckets.
    snapshot.cacheWrite = creation;
    delete snapshot.shortWrite;
    delete snapshot.longWrite;
  }
}

function addUsage(total, snapshot) {
  for (const key of Object.keys(total)) addTokens(total, key, snapshot[key]);
}

// Tool results store their output either as a string or as text blocks.
function toolResultText(content) {
  if (typeof content === 'string') return content.substring(0, 100) || 'Tool error';
  if (Array.isArray(content)) {
    const text = content
      .filter(block => block && block.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join(' ');
    return text.substring(0, 100) || 'Tool error';
  }
  return 'Tool error';
}

/**
 * Parse Claude Code session logs
 * Sessions are .jsonl files in ~/.claude/projects/<project>/
 * Each line is a JSON object with type, timestamp, message, etc.
 */
class ClaudeCodeParser {
  constructor() {
    this.name = 'Claude Code';
    this.agentName = 'claude-code';
    this.sessionPaths = [
      path.join(process.env.HOME || process.env.USERPROFILE, '.claude', 'projects'),
    ];
  }

  findSessions() {
    const sessions = [];
    for (const basePath of this.sessionPaths) {
      if (!fs.existsSync(basePath)) continue;
      const projects = fs.readdirSync(basePath);
      for (const project of projects) {
        const projectPath = path.join(basePath, project);
        if (!fs.statSync(projectPath).isDirectory()) continue;
        // Skip memory directories
        if (project === 'memory') continue;
        const files = fs.readdirSync(projectPath).filter(f => f.endsWith('.jsonl'));
        for (const file of files) {
          const filePath = path.join(projectPath, file);
          // Check if file has content
          try {
            const content = fs.readFileSync(filePath, 'utf-8').trim();
            // Match the Codex parser: two entries (e.g. one user turn and one
            // assistant turn) already carry real content. A single line is
            // usually a truncated/incomplete log.
            const hasContent = content.length > 0 && content.split('\n').length > 1;
            sessions.push({
              file: filePath,
              id: file.replace('.jsonl', ''),
              project,
              hasContent,
            });
          } catch (e) {
            // Skip
          }
        }
      }
    }
    // Sort by file modification time descending
    sessions.sort((a, b) => {
      try {
        const statA = fs.statSync(a.file);
        const statB = fs.statSync(b.file);
        return statB.mtimeMs - statA.mtimeMs;
      } catch (e) {
        return 0;
      }
    });
    return sessions;
  }

  parseSession(sessionData) {
    const filePath = typeof sessionData === 'string' ? sessionData : sessionData.file;
    const parsed = {
      id: path.basename(filePath, '.jsonl'),
      agentName: this.agentName,
      startTime: null,
      endTime: null,
      duration: 0,
      messages: [],
      toolCalls: [],
      totalTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      cost: 0,
      errors: [],
      retries: 0,
    };

    const usageById = new Map();

    const pendingCalls = new PendingCalls();
    function resolveTool(result, timestamp) {
      const isError = result.is_error === true;
      const error = isError ? toolResultText(result.content) : null;
      pendingCalls.finish(result.tool_use_id, timestamp, error);
      if (isError) parsed.errors.push({ message: error, timestamp });
    }

    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const lines = content.split('\n').filter(Boolean);

      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          const date = entry.timestamp != null ? new Date(entry.timestamp) : null;
          const timestamp = date && Number.isFinite(date.getTime()) ? date : null;

          // Track timing
          if (timestamp) {
            if (!parsed.startTime || timestamp < parsed.startTime) parsed.startTime = timestamp;
            if (!parsed.endTime || timestamp > parsed.endTime) parsed.endTime = timestamp;
          }

          // Process user messages
          if (entry.type === 'user' && entry.message) {
            const msg = entry.message;
            let textContent = '';
            if (typeof msg.content === 'string') {
              textContent = msg.content;
            } else if (Array.isArray(msg.content)) {
              textContent = msg.content
                .filter(c => c?.type === 'text')
                .map(c => c.text)
                .join(' ');
            }
            if (textContent.trim()) {
              parsed.messages.push({
                role: 'user',
                content: textContent.substring(0, 200),
                timestamp,
              });
            }

            // Most results arrive as blocks inside a user message.
            if (Array.isArray(msg.content)) {
              for (const block of msg.content) {
                if (block?.type === 'tool_result') resolveTool(block, timestamp);
              }
            }
          }

          // Process assistant messages
          if (entry.type === 'assistant' && entry.message) {
            const msg = entry.message;
            let textContent = '';

            if (typeof msg.content === 'string') {
              textContent = msg.content;
            } else if (Array.isArray(msg.content)) {
              for (const block of msg.content) {
                if (!block) continue;
                if (block.type === 'text') {
                  textContent += block.text;
                } else if (block.type === 'tool_use') {
                  const toolCall = {
                    name: block.name || 'unknown',
                    timestamp,
                    duration: null,
                    success: null,
                    error: null,
                    input: block.input ? JSON.stringify(block.input).substring(0, 80) : null,
                  };
                  parsed.toolCalls.push(toolCall);
                  pendingCalls.add(block.id, toolCall);
                }
              }
            }

            if (msg.usage && typeof msg.usage === 'object') {
              const snapshot = usageById.get(msg.id) || {};
              updateUsage(snapshot, msg.usage);
              if (msg.id) usageById.set(msg.id, snapshot);
              else addUsage(parsed.totalTokens, snapshot);
            }

            if (textContent.trim()) {
              parsed.messages.push({
                role: 'assistant',
                content: textContent.substring(0, 200),
                timestamp,
              });
            }
          }

          // Some logs store tool results directly or wrapped in "message".
          if (entry.type === 'tool_result') {
            resolveTool({
              tool_use_id: entry.message?.tool_use_id ?? entry.tool_use_id,
              is_error: entry.message?.is_error ?? entry.is_error,
              content: entry.message?.content ?? entry.content,
            }, timestamp);
          } else if (entry.type === 'error' || (entry.message && entry.message.is_error)) {
            parsed.errors.push({
              message: entry.message?.content || 'Unknown error',
              timestamp,
            });
          }
        } catch (e) {
          // Skip malformed lines
        }
      }
    } catch (e) {
      // File read error
    }

    for (const snapshot of usageById.values()) addUsage(parsed.totalTokens, snapshot);

    // Calculate duration
    if (parsed.startTime && parsed.endTime) {
      parsed.duration = (parsed.endTime - parsed.startTime) / 1000;
    }

    // Estimate cost from the shared per-agent price table
    parsed.cost = estimateCost(this.agentName, parsed.totalTokens);

    return parsed;
  }

  getTimeline(messages) {
    const timeline = [];
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      const nextMsg = messages[i + 1];
      const duration = nextMsg && msg.timestamp && nextMsg.timestamp
        ? (nextMsg.timestamp - msg.timestamp) / 1000
        : null;
      timeline.push({
        index: i,
        role: msg.role,
        timestamp: msg.timestamp,
        duration,
        contentPreview: msg.content.substring(0, 100),
      });
    }
    return timeline;
  }
}

module.exports = { ClaudeCodeParser };
