'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { SessionAnalyzer } = require('../src/analyzers/session');
const { summarize, renderReport } = require('../src/reporters/html');
const { KimiCodeParser } = require('../src/parsers/kimi-code');

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'trace-tool-health-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function write(file, events) {
    const path = join(dir, file);
    fs.mkdirSync(join(path, '..'), { recursive: true });
    fs.writeFileSync(path, events.map(e => JSON.stringify(e)).join('\n') + '\n');
  }
  function cli(...args) {
    return execFileSync(process.execPath, [join(__dirname, '../bin/cli.js'), dir, ...args], {
      encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', HOME: dir, USERPROFILE: dir },
    });
  }
  return { dir, write, cli };
}

test('unresolved calls are excluded from rates and anomaly denominators', () => {
  const toolCalls = [true, false, null, null, undefined].map(success => ({ name: 'check', success }));
  const session = { agentName: 'codex', messages: [], errors: [], toolCalls };
  const stats = SessionAnalyzer.getToolUsage(toolCalls).check;
  assert.equal(stats.count, 5);
  assert.equal(stats.failed, 1);
  assert.equal(stats.unresolved, 3);
  assert.equal(stats.successRate, 50);
  assert.match(SessionAnalyzer.detectAnomalies(session)[0].message, /1\/2 resolved/);
  assert.equal(summarize([session]).combined.unresolved, 3);
  const html = renderReport([session]);
  assert.match(html, /3 <span lang="en">unresolved/);
  assert.match(html, /次无结果/);
  const pending = toolCalls.slice(2);
  assert.equal(SessionAnalyzer.getToolUsage(pending).check.successRate, null);
  assert.deepEqual(SessionAnalyzer.detectAnomalies({ ...session, toolCalls: pending }), []);
});

test('ordinary tool names and object property names have independent counters', () => {
  const calls = ['__proto__', 'constructor', 'toString', 'run'].map(name => ({ name, success: true }));
  const usage = SessionAnalyzer.getToolUsage(calls);
  assert.deepEqual(Object.keys(usage), calls.map(c => c.name));
  for (const name of Object.keys(usage)) assert.equal(usage[name].successRate, 100);
  assert.equal({}.count, undefined);
});

test('terminal displays seconds, zero milliseconds and unavailable outcomes distinctly', t => {
  const { write, cli } = fixture(t);
  write('2026/01/01/check.jsonl', [
    { type: 'function_call', name: 'compile', call_id: 'a' },
    { type: 'function_call', name: 'wait', call_id: 'b' },
    { type: 'function_call_output', call_id: 'a' },
    { type: 'function_call', name: 'read', call_id: 'c' },
    { type: 'function_call_output', call_id: 'c', success: false },
  ].map((payload, i) => ({
    type: 'response_item', payload, timestamp: new Date([1000, 1100, 3000, 4000, 4000][i]),
  })));
  const json = JSON.parse(cli('-a', 'codex', '--json'));
  assert.equal(json.toolUsage.compile.avgDuration, 2);
  assert.equal(json.toolUsage.wait.successRate, null);
  assert.equal(json.toolUsage.read.failed, 1);
  const output = cli('-a', 'codex');
  assert.match(output, /compile.*avg 2s/);
  assert.match(output, /wait.*N\/A.*1 unresolved.*avg \?/);
  assert.match(output, /read.*avg 0ms/);
});

test('Kimi matches concurrent tool calls by ID within each agent, ignoring ambiguous results', t => {
  const { dir, write } = fixture(t);
  const log = (time, event) => ({ type: 'context.append_loop_event', time: new Date(time), event });
  write('agents/main/wire.jsonl', [
    log(1000, { type: 'tool.call', name: 'read', toolCallId: 'a' }),
    log(2000, { type: 'tool.call', name: 'test', toolCallId: 'b' }),
    log(2500, { type: 'tool.result' }),
    log(3000, { type: 'tool.result', toolCallId: 'a', isError: true }),
    log(3100, { type: 'tool.result', toolCallId: 'missing' }),
    { type: 'tool.result', event: { tool_call_id: 'b' }, time: new Date(7000) },
    log(7500, { type: 'tool.call', name: 'write', toolCallId: 'c' }),
  ]);
  write('agents/secondary/wire.jsonl', [
    log(7700, { type: 'tool.result', toolCallId: 'c' }),
    log(8000, { type: 'tool.call', name: 'edit' }),
    log(9000, { type: 'tool.result' }),
  ]);
  const parsed = new KimiCodeParser().parseSession({ id: 'fake', path: dir });
  assert.deepEqual(parsed.toolCalls.map(c => [c.success, c.duration]),
    [[false, 2], [true, 5], [null, null], [true, 1]]);
  assert.equal(parsed.errors.length, 1);
});

test('Kimi orders valid state dates before missing dates and preserves epoch zero', t => {
  const { dir, write } = fixture(t);
  write('workspace/undated/state.json', [{ createdAt: 'invalid', updatedAt: true }]);
  write('workspace/epoch/state.json', [{ createdAt: 0, updatedAt: 0 }]);
  write('workspace/recent/state.json', [{ createdAt: 0, updatedAt: '1970-01-01T00:00:02Z' }]);
  const parser = new KimiCodeParser();
  parser.sessionPaths = [dir];
  const sessions = parser.findSessions().map(s => parser.parseSession(s));
  assert.deepEqual(sessions.map(s => [s.id, s.startTime, s.endTime, s.duration]), [
    ['recent', new Date(0), new Date(2000), 2],
    ['epoch', new Date(0), new Date(0), 0],
    ['undated', null, null, 0],
  ]);
});

test('Kimi merges dated messages from each agent and retains undated messages in source order', t => {
  const { write, cli } = fixture(t);
  write('workspace/run/state.json', [{ createdAt: 'bad date', updatedAt: 'invalid' }]);
  write('workspace/run/agents/main/wire.jsonl', [
    { type: 'turn.prompt', time: 'invalid', input: 'unknown main' },
    { type: 'turn.prompt', time: 0, input: 'start' },
    { type: 'turn.response', time: 2000, output: 'main' },
    { type: 'turn.response', time: 5000, output: 'end' },
  ]);
  write('workspace/run/agents/secondary/wire.jsonl', [
    { type: 'turn.prompt', input: 'unknown secondary' },
    { type: 'turn.prompt', time: '1970-01-01T00:00:01Z', input: 'secondary' },
    { type: 'turn.response', time: 2000, output: 'same time' },
  ]);
  const report = JSON.parse(cli('-a', 'kimi-code', '--json', '-v'));
  assert.equal(report.stats.duration, 5);
  assert.deepEqual(report.timeline.map(m => m.contentPreview),
    ['start', 'secondary', 'main', 'same time', 'end', 'unknown main', 'unknown secondary']);
  assert.deepEqual(report.timeline.map(m => m.duration), [1, 1, 0, 3, null, null, null]);
  assert.equal(report.timeline[0].timestamp, '1970-01-01T00:00:00.000Z');
  assert.deepEqual(report.timeline.slice(-2).map(m => m.timestamp), [null, null]);
  assert.doesNotMatch(cli('-a', 'kimi-code', '-v'), /NaN|Invalid Date|\+\?/);
});

test('Kimi retains epoch zero, keeps unknown times null and matches reused IDs per agent', t => {
  const { dir, write } = fixture(t);
  const event = (time, type, name) => ({
    type: 'context.append_loop_event', time, event: { type, name, toolCallId: 'shared' },
  });
  write('agents/main/wire.jsonl', [
    event(0, 'tool.call', 'read'),
    event(0, 'tool.result'),
    event(null, 'tool.call', 'pending'),
  ]);
  write('agents/secondary/wire.jsonl', [
    event(1000, 'tool.result'),
    event('invalid', 'tool.call', 'test'),
    event(3000, 'tool.result'),
  ]);
  const parsed = new KimiCodeParser().parseSession({ id: 'fake', path: dir });
  assert.equal(parsed.startTime.getTime(), 0);
  assert.equal(parsed.duration, 3);
  assert.deepEqual(parsed.toolCalls.map(c => [c.name, c.timestamp, c.success, c.duration]), [
    ['read', new Date(0), true, 0], ['pending', null, null, null], ['test', null, true, null],
  ]);
});

test('malformed Kimi counters never turn the cost into a concatenated string', t => {
  const { dir, write } = fixture(t);
  write('agents/main/wire.jsonl', [
    { type: 'usage.record', usage: { inputOther: 1000, output: 3, inputCacheRead: -1 } },
    { type: 'usage.record', usage: { inputOther: '10', output: 2, inputCacheCreation: 0.25 } },
    { type: 'turn.usage', usage: { input_tokens: 1000, output_tokens: '10' } },
  ]);
  const parsed = new KimiCodeParser().parseSession({ id: 'fake', path: dir });
  assert.deepEqual(parsed.totalTokens, { input: 2000, output: 5, cacheRead: 0, cacheWrite: 0 });
  assert.equal(summarize([parsed]).combined.tokens, 2005);
});
