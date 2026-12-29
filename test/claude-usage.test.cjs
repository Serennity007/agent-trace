'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { ClaudeCodeParser } = require('../src/parsers/claude-code');
const { SessionAnalyzer } = require('../src/analyzers/session');

function parse(...events) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-trace-claude-'));
  try {
    const file = join(dir, 'synthetic.jsonl');
    writeFileSync(file, events.map(event => JSON.stringify(event)).join('\n'));
    return new ClaudeCodeParser().parseSession(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const assistant = (id, usage, content = [], timestamp) => ({
  type: 'assistant', timestamp, message: { id, usage, content },
});
const call = id => ({ type: 'tool_use', id, name: 'Read' });
const result = (tool_use_id, is_error = false) => ({
  type: 'tool_result', tool_use_id, is_error, content: [{ type: 'text', text: is_error ? 'failed' : 'ok' }],
});
const user = (timestamp, ...content) => ({ type: 'user', timestamp, message: { content } });

test('reconciles partial and repeated usage per Claude response, including interleaved IDs', () => {
  const parsed = parse(
    assistant('a', { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 80 }, [call('first')]),
    assistant('b', {}),
    assistant('a', { output_tokens: 1000, cache_read_input_tokens: 0 }, [call('second')]),
    assistant('b', { input_tokens: 100, output_tokens: 20 }),
    assistant('b', { input_tokens: 100, output_tokens: 20 }),
    assistant('a', { input_tokens: '9', output_tokens: null }),
  );
  assert.deepEqual(parsed.totalTokens, { input: 1100, output: 1020, cacheRead: 0, cacheWrite: 0 });
  assert.ok(Math.abs(parsed.cost - 0.0186) < 1e-12);
  assert.deepEqual(SessionAnalyzer.getCostBreakdown(parsed).total, { tokens: 2120, cost: parsed.cost });
  assert.equal(parsed.toolCalls.length, 2);
});

test('invalid counts cannot concatenate or poison totals, and ID-less events count independently', () => {
  const parsed = parse(
    assistant(undefined, { input_tokens: 1000, output_tokens: 5 }),
    assistant(null, { input_tokens: '10', output_tokens: 5, cache_read_input_tokens: -9 }),
    assistant(undefined, { input_tokens: 1000, output_tokens: 5 }),
    assistant('other', { input_tokens: 1.5, output_tokens: Number.MAX_SAFE_INTEGER + 1,
      cache_read_input_tokens: true, cache_creation_input_tokens: -8 }),
  );
  assert.deepEqual(parsed.totalTokens, { input: 2000, output: 15, cacheRead: 0, cacheWrite: 0 });
});

test('prefers an explicit write total over split TTLs and accepts both split formats', () => {
  const parsed = parse(
    assistant('a', { cache_creation_input_tokens: 75, cache_creation: { ephemeral_5m_input_tokens: 75 } }),
    assistant('b', { cache_creation_input_tokens: { ephemeral_5m_input_tokens: 13, ephemeral_1h_input_tokens: 7 } }),
    assistant('c', { cache_creation: { ephemeral_5m_input_tokens: 40 } }),
    assistant('c', { cache_creation: { ephemeral_1h_input_tokens: 2, ephemeral_5m_input_tokens: 'bad' } }),
    assistant('d', { cache_creation_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 9 } }),
    assistant('e', { cache_creation_input_tokens: -1, cache_creation: { ephemeral_1h_input_tokens: 5 } }),
  );
  assert.equal(parsed.totalTokens.cacheWrite, 75 + 20 + 42 + 5);
});

test('retains a consistent cache breakdown across total and partial usage updates', () => {
  const split = { ephemeral_5m_input_tokens: 60, ephemeral_1h_input_tokens: 15 };
  const parsed = parse(
    assistant('a', { cache_creation_input_tokens: 75, cache_creation: split }),
    assistant('a', { cache_creation: { ephemeral_1h_input_tokens: 18 } }),
    assistant('b', { cache_creation: split }),
    assistant('b', { cache_creation_input_tokens: 75 }),
    assistant('b', { cache_creation: { ephemeral_5m_input_tokens: 0 } }),
  );
  assert.equal(parsed.totalTokens.cacheWrite, 78 + 15);
});

test('a conflicting cache total invalidates old TTLs, including after a reset', () => {
  const split = { ephemeral_5m_input_tokens: 60, ephemeral_1h_input_tokens: 15 };
  const parsed = parse(
    assistant('a', { cache_creation: split }),
    assistant('a', { cache_creation_input_tokens: 0, cache_creation: split }),
    assistant('a', { cache_creation: { ephemeral_1h_input_tokens: 7 } }),
    assistant('b', { cache_creation_input_tokens: 90, cache_creation: split }),
  );
  assert.equal(parsed.totalTokens.cacheWrite, 7 + 90);
});

test('matches wrapped, direct and nested results to concurrent calls and times them independently', () => {
  const parsed = parse(
    assistant('a', {}, [call('one'), call('two'), call('three')], '2026-01-01T00:00:01Z'),
    { type: 'tool_result', message: result('one', true), timestamp: '2026-01-01T00:00:02.500Z' },
    user('2026-01-01T00:00:03Z', result('three')),
    { ...result('two'), timestamp: '2026-01-01T00:00:05Z' },
  );
  assert.deepEqual(parsed.toolCalls.map(c => [c.success, c.duration, c.error]), [
    [false, 1.5, 'failed'], [true, 4, null], [true, 2, null],
  ]);
  assert.deepEqual(parsed.errors.map(e => e.message), ['failed']);
});

test('ambiguous, unknown and duplicate results never overwrite a pending or completed call', () => {
  const parsed = parse(
    assistant('a', {}, [call('first'), call('second')]),
    result(undefined, true),
    user(undefined, result('first'), result('first', true), result('unknown', true)),
  );
  assert.deepEqual(parsed.toolCalls.map(c => c.success), [true, null]);
  assert.equal(parsed.errors.length, 3);
});

test('only a sole pending call can use an ID-less result, and invalid timings stay unknown', () => {
  const parsed = parse(
    assistant('a', {}, [call('a')], '2026-01-01T00:00:03Z'),
    user('2026-01-01T00:00:02Z', result(undefined, true)),
    assistant('b', {}, [call(undefined)], 'invalid'),
    { type: 'tool_result', message: result(undefined), timestamp: '2026-01-01T00:00:04Z' },
    assistant('c', {}, [call(undefined), call(undefined)]),
    user(undefined, result(undefined)),
  );
  assert.deepEqual(parsed.toolCalls.map(c => [c.success, c.duration]), [
    [false, null], [true, null], [null, null], [null, null],
  ]);
});
