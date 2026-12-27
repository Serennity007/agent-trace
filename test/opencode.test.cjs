'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { OpenCodeParser } = require('../src/parsers/opencode');
const { summarize } = require('../src/reporters/html');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-opencode-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, data) => {
    const file = path.join(dir, name + '.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const parser = new OpenCodeParser();
  parser.sessionPaths = [dir];
  const json = (...args) => JSON.parse(execFileSync(process.execPath,
    [path.join(__dirname, '../bin/cli.js'), dir, '-a', 'opencode', '--json', ...args],
    { encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } }));
  return { write, parser, json };
}

const message = (input, output) => ({ role: 'assistant', tokens: { input, output } });

test('flat sessions use populated turns when messages is empty and keep filename IDs', t => {
  const { write, json } = fixture(t);
  write('empty', { messages: [] });
  write('metadata', { id: 'unrelated' });
  write('normal', { messages: [message(55, 6)] });
  write('turns', { messages: [], turns: [message(100, 20)] });
  const reports = json();
  assert.deepEqual(reports.map(r => r.session), ['turns', 'normal']);
  assert.equal(reports.reduce((total, r) => total + r.costBreakdown.total.tokens, 0), 181);
  assert.equal(json('-s', 'turns').session, 'turns');
});

test('--all adds empty sessions but never treats unrelated JSON as a session', t => {
  const { write, parser, json } = fixture(t);
  write('empty', { messages: [] });
  write('empty-turns', { turns: [] });
  write('metadata', { id: 'unrelated' });
  write('bad', { id: 'bad', messages: 'not an array' });
  assert.deepEqual(json(), []);
  assert.deepEqual(json('--all').map(r => r.session).sort(), ['empty', 'empty-turns']);
  assert.deepEqual(parser.findSessions().map(s => s.hasContent), [false, false]);
});

test('library path, discovery record and raw payload agree on IDs and message precedence', t => {
  const { write, parser } = fixture(t);
  const file = write('example.json.log', {
    messages: [message(12, 7)], turns: [message(100, 20)],
  });
  const [record] = parser.findSessions();
  for (const input of [file, record, record.data]) {
    const result = parser.parseSession(input);
    assert.equal(result.id, 'example.json.log');
    assert.equal(result.messages.length, 1);
    assert.equal(result.totalTokens.input, 12);
  }
});

test('explicit IDs survive selection when a malformed messages field accompanies valid turns', t => {
  const { write, json } = fixture(t);
  write('alias', { id: 'actual', messages: {}, turns: [message(5, 3)] });
  const report = json('-s', 'actual');
  assert.equal(report.session, 'actual');
  assert.equal(report.costBreakdown.total.tokens, 8);
});

test('tree exports can also carry inline turns without separate message files', t => {
  const { write, json } = fixture(t);
  write('storage/session/example/ses_inline', { messages: [], turns: [message(9, 4)] });
  const report = json();
  assert.equal(report.session, 'ses_inline');
  assert.equal(report.costBreakdown.total.tokens, 13);
});

test('flat exports retain explicit failures and zero-second calls in JSON and HTML', t => {
  const { write, parser, json } = fixture(t);
  const file = write('timed', { messages: [{ role: 'assistant', tool_calls: [
    { name: 'test', success: false, duration: 0 },
    { name: 'test', success: true, duration: 2 },
  ] }] });
  const report = json();
  assert.equal(report.toolUsage.test.avgDuration, 1);
  assert.equal(report.toolUsage.test.successRate, 50);
  assert.equal(report.stats.errors, 1);
  assert.ok(report.anomalies.some(a => a.type === 'tool_failures'));
  assert.equal(summarize([parser.parseSession(file)]).combined.failed, 1);
});

test('flat and tree exports distinguish running, failed and completed tools', t => {
  const { write, parser, json } = fixture(t);
  const states = [
    { status: 'running' }, { status: 'pending' }, { status: 'failed' },
    { status: 'error', error: { message: 'exit 1' } },
    { status: 'completed', time: { start: 1700000000000, end: 1700000000250 } },
    {},
  ];
  const tree = write('storage/session/demo/ses_status', { id: 'ses_status' });
  write('storage/message/ses_status/msg_a', message(1, 3));
  states.forEach((state, i) => write('storage/part/ses_status/msg_a/part_' + i,
    { id: 'part_' + i, type: 'tool', tool: 'constructor', state }));
  const flat = write('flat', { turns: [{ toolCalls: states.map(state => ({ name: 'constructor', ...state })) }] });
  for (const file of [tree, flat]) {
    const parsed = parser.parseSession(file);
    assert.deepEqual(parsed.toolCalls.map(c => c.success), [null, null, false, false, true, true]);
    assert.deepEqual(parsed.errors.map(e => e.message), ['Tool error', 'exit 1']);
    assert.equal(parser.analyzeToolHealth(parsed.toolCalls).constructor.unresolved, 2);
    assert.equal(summarize([parsed]).combined.failed, 2);
    if (file === tree) assert.equal(parsed.toolCalls[4].duration, 0.25);
  }
  for (const report of json()) {
    assert.equal(report.toolUsage.constructor.unresolved, 2);
    assert.equal(report.toolUsage.constructor.successRate, 50);
  }
});

test('invalid counters and unsafe sums leave valid buckets intact', t => {
  const { write, parser, json } = fixture(t);
  const file = write('tokens', { messages: [
    message(10, 12),
    { usage: { input: -6, output: 0.25, reasoning: 2, cache: { read: '3', write: 5 } } },
    { usage: { input_tokens: 4, output_tokens: 1, reasoning_tokens: -4,
      cache_read_input_tokens: 8, cache_creation_input_tokens: Number.MAX_SAFE_INTEGER + 1 } },
    { tokens: { input: Number.MAX_SAFE_INTEGER, cache: { read: -1, write: -1 } } },
  ] });
  const parsed = parser.parseSession(file);
  assert.deepEqual(parsed.totalTokens, { input: 14, output: 15, cacheRead: 8, cacheWrite: 5 });
  assert.equal(json().costBreakdown.total.tokens, 42);
  assert.equal(summarize([parsed]).combined.tokens, 42);
});
