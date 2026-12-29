const fs = require('fs');
const path = require('path');
const { estimateCost } = require('../pricing');
const { validCount, addTokens } = require('./token-counts');
const { PendingCalls } = require('./pending-calls');

// Each cache bucket is a subset of the input count. Normalize each event
// separately because older and newer logs use different cache field names.
function tokenBuckets(usage) {
  if (!usage || (usage.input_tokens == null && usage.output_tokens == null)) return null;

  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheRead = usage.cached_input_tokens ?? usage.cache_read_input_tokens
    ?? usage.input_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = usage.cache_write_input_tokens ?? usage.cache_creation_input_tokens
    ?? usage.input_tokens_details?.cache_creation_tokens ?? 0;
  if (![input, output, cacheRead, cacheWrite].every(validCount)
      || cacheRead + cacheWrite > input) return null;

  return { input: input - cacheRead - cacheWrite, output, cacheRead, cacheWrite };
}

/**
 * Parse Codex session logs
 * Codex stores sessions in ~/.codex/sessions/<year>/<month>/<day>/ as .jsonl files
 * Entry types: session_meta, event_msg, response_item, world_state, turn_context
 * Message types in event_msg: user_message, agent_message, token_count
 */
class CodexParser {
  constructor() {
    this.name = 'Codex';
    this.agentName = 'codex';
    this.sessionPaths = [
      path.join(process.env.HOME || process.env.USERPROFILE, '.codex', 'sessions'),
    ];
  }

  findSessions() {
    const sessions = [];
    for (const basePath of this.sessionPaths) {
      if (!fs.existsSync(basePath)) continue;
      // A shared root can also contain project/session/subagents/*.jsonl.
      const years = fs.readdirSync(basePath).filter(y => /^\d{4}$/.test(y));
      for (const year of years) {
        const yearPath = path.join(basePath, year);
        if (!fs.statSync(yearPath).isDirectory()) continue;
        const months = fs.readdirSync(yearPath).filter(m => /^(0?[1-9]|1[0-2])$/.test(m));
        for (const month of months) {
          const monthPath = path.join(yearPath, month);
          if (!fs.statSync(monthPath).isDirectory()) continue;
          const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
          const days = fs.readdirSync(monthPath).filter(d => /^\d{1,2}$/.test(d) && +d >= 1 && +d <= lastDay);
          for (const day of days) {
            const dayPath = path.join(monthPath, day);
            if (!fs.statSync(dayPath).isDirectory()) continue;
            const files = fs.readdirSync(dayPath).filter(f => f.endsWith('.jsonl'));
            for (const file of files) {
              const filePath = path.join(dayPath, file);
              try {
                const content = fs.readFileSync(filePath, 'utf-8').trim();
                const hasContent = content.length > 0 && content.split('\n').length > 1;
                sessions.push({
                  file: filePath,
                  id: file.replace('.jsonl', ''),
                  date: `${year}-${month}-${day}`,
                  hasContent,
                });
              } catch (e) {
                // Skip
              }
            }
          }
        }
      }
    }
    sessions.sort((a, b) => {
      try {
        return fs.statSync(b.file).mtimeMs - fs.statSync(a.file).mtimeMs;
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

    const pendingCalls = new PendingCalls();

    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const lines = content.split('\n').filter(Boolean);

      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          const date = entry.timestamp != null ? new Date(entry.timestamp) : null;
          const timestamp = date && Number.isFinite(date.getTime()) ? date : null;
          const type = entry.type;
          const payload = entry.payload || {};

          // Track timing
          if (timestamp) {
            if (!parsed.startTime || timestamp < parsed.startTime) parsed.startTime = timestamp;
            if (!parsed.endTime || timestamp > parsed.endTime) parsed.endTime = timestamp;
          }

          // event_msg type
          if (type === 'event_msg') {
            // User messages
            if (payload.type === 'user_message' && payload.message) {
              parsed.messages.push({
                role: 'user',
                content: String(payload.message).substring(0, 200),
                timestamp,
              });
            }

            // Agent messages
            if (payload.type === 'agent_message' && payload.message) {
              parsed.messages.push({
                role: 'assistant',
                content: String(payload.message).substring(0, 200),
                timestamp,
              });
            }

            // A cumulative snapshot already includes this turn. Only add a
            // per-turn delta until the next valid snapshot replaces the sum.
            if (payload.type === 'token_count' && payload.info) {
              const snapshot = tokenBuckets(payload.info.total_token_usage);
              if (snapshot) {
                parsed.totalTokens = snapshot;
              } else {
                const delta = tokenBuckets(payload.info.last_token_usage);
                if (delta) {
                  for (const key of Object.keys(delta)) addTokens(parsed.totalTokens, key, delta[key]);
                }
              }
            }
          }

          // response_item type
          if (type === 'response_item') {
            // Messages
            if (payload.type === 'message') {
              const role = payload.role;
              let textContent = '';

              if (Array.isArray(payload.content)) {
                for (const block of payload.content) {
                  if (block.type === 'input_text' || block.type === 'output_text' || block.type === 'text') {
                    textContent += block.text || '';
                  }
                }
              } else if (typeof payload.content === 'string') {
                textContent = payload.content;
              }

              if (textContent.trim()) {
                parsed.messages.push({
                  role: role === 'user' ? 'user' : 'assistant',
                  content: textContent.substring(0, 200),
                  timestamp,
                });
              }
            }

            // Codex can run tools concurrently. An output identifies its call
            // even when a later call was logged before this one finished.
            if (payload.type === 'custom_tool_call' || payload.type === 'function_call') {
              const call = {
                name: payload.name || 'unknown',
                timestamp,
                duration: null,
                success: null,
                error: null,
                input: payload.arguments ? String(payload.arguments).substring(0, 80) : null,
              };
              parsed.toolCalls.push(call);
              pendingCalls.add(payload.call_id, call);
            }

            if (payload.type === 'custom_tool_call_output' || payload.type === 'function_call_output') {
              const error = payload.error || payload.is_error || payload.success === false
                ? String(payload.error || 'Tool error').substring(0, 100) : null;
              const call = pendingCalls.finish(payload.call_id, timestamp, error);
              // The common handler below already records non-empty string errors.
              if (call && error && !(typeof payload.error === 'string' && payload.error)) {
                parsed.errors.push({ message: error, timestamp });
              }
            }
          }

          // Errors
          if (type === 'error' || (payload.error && typeof payload.error === 'string')) {
            parsed.errors.push({
              message: String(payload.error || payload.message || 'Unknown error').substring(0, 100),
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

module.exports = { CodexParser };
