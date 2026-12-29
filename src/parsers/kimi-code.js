const fs = require('fs');
const path = require('path');
const { estimateCost } = require('../pricing');
const { addTokens } = require('./token-counts');
const { PendingCalls } = require('./pending-calls');

function callId(event) {
  return event.toolCallId ?? event.tool_call_id ?? event.callId ?? event.call_id ?? event.id;
}

function parseTime(value) {
  // Numeric timestamps are milliseconds. Zero is valid, null and booleans are not.
  if (typeof value !== 'number' && typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Parse Kimi Code session logs
 * Sessions: ~/.kimi-code/sessions/<workspace>/<session>/
 * Conversation: agents/<agent-id>/wire.jsonl (main plus subagents)
 */
class KimiCodeParser {
  constructor() {
    this.name = 'Kimi Code';
    this.agentName = 'kimi-code';
    this.sessionPaths = [
      path.join(process.env.HOME || process.env.USERPROFILE, '.kimi-code', 'sessions'),
    ];
  }

  /**
   * Every wire.jsonl under a session's agents/ directory, main first.
   * Subagent calls are written to agents/<agent-id>/wire.jsonl, so all of
   * them have to be read for the session totals to be complete.
   */
  getWireFiles(sessionPath) {
    const agentsPath = path.join(sessionPath, 'agents');
    if (!fs.existsSync(agentsPath)) return [];

    let agentDirs;
    try {
      agentDirs = fs.readdirSync(agentsPath);
    } catch (e) {
      return [];
    }
    agentDirs.sort((a, b) => {
      if (a === 'main') return -1;
      if (b === 'main') return 1;
      return a.localeCompare(b);
    });

    const wireFiles = [];
    for (const agentDir of agentDirs) {
      const agentPath = path.join(agentsPath, agentDir);
      try {
        if (!fs.statSync(agentPath).isDirectory()) continue;
      } catch (e) {
        continue;
      }
      const wireFile = path.join(agentPath, 'wire.jsonl');
      if (fs.existsSync(wireFile)) wireFiles.push(wireFile);
    }
    return wireFiles;
  }

  findSessions() {
    const sessions = [];
    for (const basePath of this.sessionPaths) {
      if (!fs.existsSync(basePath)) continue;
      const workspaces = fs.readdirSync(basePath);
      for (const workspace of workspaces) {
        const workspacePath = path.join(basePath, workspace);
        if (!fs.statSync(workspacePath).isDirectory()) continue;
        const sessionDirs = fs.readdirSync(workspacePath);
        for (const sessionDir of sessionDirs) {
          const sessionPath = path.join(workspacePath, sessionDir);
          const stateFile = path.join(sessionPath, 'state.json');
          if (fs.existsSync(stateFile)) {
            try {
              const state = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
              // Check if any agent wire.jsonl has actual content
              let hasContent = false;
              for (const wireFile of this.getWireFiles(sessionPath)) {
                if (fs.readFileSync(wireFile, 'utf-8').trim().length > 0) {
                  hasContent = true;
                  break;
                }
              }
              sessions.push({ path: sessionPath, id: sessionDir, state, workspace, hasContent });
            } catch (e) { /* skip */ }
          }
        }
      }
    }
    // Show the most recent sessions first, followed by those without a valid date.
    const updated = s => parseTime(s.state?.updatedAt)?.getTime() ?? Number.MIN_SAFE_INTEGER;
    sessions.sort((a, b) => updated(b) - updated(a));
    return sessions;
  }

  parseSession(session) {
    const parsed = {
      id: session.id,
      agentName: this.agentName,
      startTime: parseTime(session.state?.createdAt),
      endTime: parseTime(session.state?.updatedAt),
      duration: 0,
      messages: [],
      toolCalls: [],
      totalTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      cost: 0,
      errors: [],
      retries: 0,
      workspace: session.workspace,
    };

    // Parse every agent wire.jsonl (main plus subagents) for conversation data
    for (const wireFile of this.getWireFiles(session.path)) {
      // Track tool calls to match with results within one agent's log
      const pendingToolCalls = new PendingCalls();

      try {
        const content = fs.readFileSync(wireFile, 'utf-8');
        const lines = content.split('\n').filter(Boolean);

        for (const line of lines) {
          try {
            const entry = JSON.parse(line);
            const timestamp = parseTime(entry.time);

            if (timestamp) {
              if (!parsed.startTime || timestamp < parsed.startTime) parsed.startTime = timestamp;
              if (!parsed.endTime || timestamp > parsed.endTime) parsed.endTime = timestamp;
            }

            // User messages: turn.prompt
            if (entry.type === 'turn.prompt' && entry.input) {
              const text = Array.isArray(entry.input)
                ? entry.input.filter(i => i.type === 'text').map(i => i.text).join(' ')
                : String(entry.input);
              if (text.trim()) {
                parsed.messages.push({ role: 'user', content: text.substring(0, 200), timestamp });
              }
            }

            // Tool calls: nested in context.append_loop_event
            if (entry.type === 'context.append_loop_event' && entry.event) {
              const event = entry.event;

              // Tool call
              if (event.type === 'tool.call') {
                const toolCall = {
                  name: event.name || 'unknown',
                  timestamp,
                  duration: null,
                  success: null,
                  error: null,
                  input: event.description || event.args?.command?.substring?.(0, 80) || null,
                };
                parsed.toolCalls.push(toolCall);
                pendingToolCalls.add(callId(event), toolCall);
              }

              // Assistant text output
              if (event.type === 'content.part' && event.part) {
                if (event.part.type === 'text' && event.part.text && event.part.text.trim()) {
                  parsed.messages.push({
                    role: 'assistant',
                    content: event.part.text.substring(0, 200),
                    timestamp,
                  });
                }
              }

              // Also check for direct content text
              if (event.type === 'text' && event.text && event.text.trim()) {
                parsed.messages.push({
                  role: 'assistant',
                  content: event.text.substring(0, 200),
                  timestamp,
                });
              }
            }

            // Direct assistant response
            if (entry.type === 'turn.response' && entry.output) {
              const text = Array.isArray(entry.output)
                ? entry.output.filter(i => i.type === 'text').map(i => i.text).join(' ')
                : String(entry.output);
              if (text.trim()) {
                parsed.messages.push({ role: 'assistant', content: text.substring(0, 200), timestamp });
              }
            }

            // Token usage: usage.record carries four buckets. Keep them
            // separate so cache reads and cache writes are priced correctly.
            if (entry.type === 'usage.record' && entry.usage) {
              addTokens(parsed.totalTokens, 'input', entry.usage.inputOther);
              addTokens(parsed.totalTokens, 'output', entry.usage.output);
              addTokens(parsed.totalTokens, 'cacheRead', entry.usage.inputCacheRead);
              addTokens(parsed.totalTokens, 'cacheWrite', entry.usage.inputCacheCreation);
            }

            // Token usage from turn.usage
            if (entry.type === 'turn.usage' && entry.usage) {
              addTokens(parsed.totalTokens, 'input', entry.usage.input_tokens);
              addTokens(parsed.totalTokens, 'output', entry.usage.output_tokens);
            }

            // Some exports wrap results in a loop event, others log them directly.
            const result = entry.type === 'context.append_loop_event' ? entry.event : entry;
            if (result?.type === 'tool.result') {
              const details = result.event || result;
              const failed = details.error || details.isError || details.is_error || details.success === false;
              const error = failed ? String(details.error || 'Tool error').substring(0, 100) : null;
              pendingToolCalls.finish(callId(details) ?? callId(result), timestamp, error);
              if (error) parsed.errors.push({ message: error, timestamp });
            }

            // Retry detection
            if (entry.type === 'retry' || entry.type === 'model.retry') {
              parsed.retries++;
            }
          } catch (e) { /* skip malformed */ }
        }
      } catch (e) { /* file read error */ }
    }

    // Merge messages only after resolving calls within each agent's own log.
    // Stable sorting preserves source order for ties and for undated messages at the end.
    const messageTime = m => m.timestamp?.getTime() ?? Number.MAX_SAFE_INTEGER;
    parsed.messages.sort((a, b) => messageTime(a) - messageTime(b));

    if (parsed.startTime && parsed.endTime && parsed.endTime >= parsed.startTime) {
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

module.exports = { KimiCodeParser };
