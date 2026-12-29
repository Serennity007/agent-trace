'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { CodexParser } = require('../src/parsers/codex');
const { SessionAnalyzer } = require('../src/analyzers/session');
const { estimateCost } = require('../src/pricing');

function parse(...events) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-trace-codex-'));
  try {
    const file = join(dir, 'synthetic.jsonl');
    const lines = events.map(info => JSON.stringify({
      type: 'event_msg', payload: { type: 'token_count', info },
    }));
    writeFileSync(file, lines.join('\n') + '\n');
    return new CodexParser().parseSession(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const delta = usage => ({ last_token_usage: usage });
const snapshot = usage => ({ total_token_usage: usage });

test('adds Codex deltas with separate cache buckets and consistent pricing', () => {
  const parsed = parse(
    delta({ input_tokens: 1000, output_tokens: 200, cached_input_tokens: 300, cache_write_input_tokens: 20 }),
    delta({ input_tokens: 25, output_tokens: 5, input_tokens_details: { cached_tokens: 10, cache_creation_tokens: 5 } }),
  );
  const expected = { input: 690, output: 205, cacheRead: 310, cacheWrite: 25 };
  assert.deepEqual(parsed.totalTokens, expected);
  assert.equal(parsed.cost, estimateCost('codex', expected));
  assert.deepEqual(SessionAnalyzer.getCostBreakdown(parsed).total, { tokens: 1230, cost: parsed.cost });
});

test('a snapshot replaces earlier deltas and wins over a simultaneous delta', () => {
  const cumulative = snapshot({ input_tokens: 300, output_tokens: 70, cache_read_input_tokens: 50 });
  const parsed = parse(
    delta({ input_tokens: 20, output_tokens: 10 }),
    { ...cumulative, ...delta({ input_tokens: 40, output_tokens: 20 }) },
    cumulative,
    delta({ input_tokens: 10, output_tokens: 7, cache_creation_input_tokens: 2 }),
  );
  assert.deepEqual(parsed.totalTokens, { input: 258, output: 77, cacheRead: 50, cacheWrite: 2 });
});

test('an invalid snapshot permits delta fallback and invalid events preserve usage', () => {
  const parsed = parse(
    snapshot({ input_tokens: 80, output_tokens: 20 }),
    { ...snapshot({}), ...delta({ input_tokens: 5, output_tokens: 1 }) },
    snapshot({ input_tokens: '12', output_tokens: -1 }),
    snapshot({ total_tokens: 123 }),
    snapshot({ input_tokens: 20, cached_input_tokens: 18, cache_write_input_tokens: 3 }),
    delta({ input_tokens: null, output_tokens: 1.5 }),
    snapshot({}),
  );
  assert.deepEqual(parsed.totalTokens, { input: 85, output: 21, cacheRead: 0, cacheWrite: 0 });
});

test('a later valid cumulative snapshot supersedes interim usage, including caches', () => {
  const parsed = parse(
    snapshot({ input_tokens: 100, output_tokens: 12, cached_input_tokens: 80 }),
    delta({ input_tokens: 35, output_tokens: 7 }),
    snapshot({ input_tokens: 120, output_tokens: 25, cached_input_tokens: 0 }),
  );
  assert.deepEqual(parsed.totalTokens, { input: 120, output: 25, cacheRead: 0, cacheWrite: 0 });
});

test('equal deltas are separate turns, while a numeric zero snapshot is authoritative', () => {
  const turn = delta({ input_tokens: 10, output_tokens: 2 });
  assert.deepEqual(parse(turn, turn).totalTokens, { input: 20, output: 4, cacheRead: 0, cacheWrite: 0 });
  const reset = parse(turn, snapshot({ input_tokens: 0, output_tokens: 0 }));
  assert.deepEqual(reset.totalTokens, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  assert.equal(reset.cost, 0);
});
