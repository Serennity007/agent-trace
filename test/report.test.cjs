'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { renderReport, summarize } = require('../src/reporters/html');

const root = path.resolve(__dirname, '..');
const demo = path.join(root, 'examples/report-demo');
const session = (agentName, totalTokens) => ({ agentName, totalTokens, messages: [], toolCalls: [] });

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-trace-report-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'usage report.html');
  const read = () => fs.readFileSync(file, 'utf8');
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'bin/cli.js'), ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir },
  });
  return { dir, file, read, run };
}

test('price each agent separately and count only explicit tool failures', () => {
  const a = session('codex', { input: 1e6, cacheRead: 1e6 });
  a.messages.push({ role: 'user' });
  a.toolCalls.push({ success: false }, { success: true }, {});
  const b = session('claude-code', { input: 1e6, cacheWrite: 1e6 });
  const c = session('codex', { output: 1e6 });
  const { combined, rows } = summarize([b, a, c]);
  assert.deepEqual(rows.map(row => [row.agent, row.sessions, row.cost]),
    [['codex', 2, 13.75], ['claude-code', 1, 6.75]]);
  assert.equal(combined.cost, 20.50);
  assert.equal(combined.tokens, 5e6);
  assert.deepEqual(combined.usage.map(part => part.cost), [5.5, 10, 1.25, 3.75]);
  assert.equal(combined.messages, 1);
  assert.equal(combined.calls, 3);
  assert.equal(combined.failed, 1);
});

test('HTML weights tool success by known calls and recalculates per agent', () => {
  const a = session('codex', {});
  const b = session('opencode', {});
  a.toolCalls = [{ success: true }, { success: false }, {}, { success: null }];
  b.toolCalls = [{ success: true }];
  const outcomes = [...renderReport([a, b]).matchAll(/<div class="outcomes">(.+?)<\/div>/g)].map(m => m[1]);
  assert.equal(outcomes.length, 3);
  assert.match(outcomes[0], /66\.7%.*2 of 3 known outcomes succeeded.*已知结果 3 次，成功 2 次/);
  assert.match(outcomes[1], /50\.0%.*1 of 2/);
  assert.match(outcomes[2], /100\.0%.*1 of 1/);
});

test('HTML distinguishes all failures from missing outcomes and no calls', () => {
  const record = session('kimi-code', {});
  for (const calls of [[], [{}], [{ success: null }, { success: 'unknown' }]]) {
    record.toolCalls = calls;
    assert.match(renderReport([record]), /<b>—<\/b>.*No known outcomes.*暂无已知结果/);
  }
  record.toolCalls = [{ success: false }, {}];
  assert.match(renderReport([record]), /<b>0\.0%<\/b>.*0 of 1/);
});

test('an offline report never embeds raw session metadata, text or tool details', () => {
  const marker = 'NOT-FOR-EXPORT</style><script>alert(1)</script>';
  const raw = {
    ...session('opencode', { input: 1 }),
    id: marker, path: marker, model: marker, startTime: marker,
    messages: [{ content: marker }], errors: [{ message: marker }],
    toolCalls: [{ name: marker, input: marker, error: marker, success: false }],
  };
  const html = renderReport([raw]);
  assert.doesNotMatch(html, /NOT-FOR-EXPORT|<script|<link|<iframe|https?:|url\(/i);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /&lt;\$0\.0001/);
  assert.match(html, /智能体用量/);
  assert.match(html, /Agent usage/);
  assert.match(html, /id="pick-1"/);
  assert.match(html, /id="view-1"/);
});

test('unrecognized labels and invalid token counts fail before interpolation', () => {
  assert.throws(() => renderReport([session('<script>', {})]), /Unsupported agent/);
  for (const input of [-1, NaN, Infinity, 1.1, Number.MAX_SAFE_INTEGER + 1, '<b>1</b>']) {
    assert.throws(() => renderReport([session('codex', { input })]), /integer token counts/);
  }
});

test('mixed demo includes every agent, with totals matching the CLI JSON even with --top 1', t => {
  const { file, read, run } = setup(t);
  const result = run(demo, '--html', file, '--top', '1');
  assert.equal(result.status, 0, result.stderr);
  const raw = run(demo, '--json');
  assert.equal(raw.status, 0, raw.stderr);
  const records = JSON.parse(raw.stdout);
  assert.equal(records.length, 6);
  assert.equal(new Set(records.map(s => s.agent)).size, 4);
  const tokens = records.flatMap(s => Object.values(s.stats.totalTokens)).reduce((sum, n) => sum + n, 0);
  const cost = records.reduce((sum, s) => sum + s.stats.estimatedCost, 0);
  assert.equal(tokens, 1233900);
  const html = read();
  assert.ok(html.includes('<strong>$' + cost.toFixed(4) + '</strong>'));
  assert.match(html, /<strong>1,233,900<\/strong>/);
  assert.match(html, /81,180<\/td>\s*<td>6\.6%<\/td><td>\$0\.9870<\/td>\s*<td>40\.8%<\/td>/);
  assert.equal((html.match(/class="split"/g) || []).length, 10);
  assert.equal((html.match(/class="bar-row"/g) || []).length, 4);
  assert.match(html, /93\.3%.*14 of 15 known outcomes succeeded/);
  assert.match(html, /66\.7%.*2 of 3 known outcomes succeeded/);
  assert.doesNotMatch(html, /Synthetic request|synthetic-open|codex-1|example-2|Synthetic failure/);
});

test('the downloadable sample matches a fresh export of the bundled synthetic logs', t => {
  const { file, read, run } = setup(t);
  const result = run(demo, '--html', file);
  assert.equal(result.status, 0, result.stderr);
  const sample = fs.readFileSync(path.join(root, 'docs/synthetic-report.html'), 'utf8');
  const normalize = text => text.replace(/\r\n/g, '\n');
  assert.equal(normalize(sample), normalize(read()), 'Regenerate the sample following docs/first-run.md');
});

test('agent and session filters apply before export and output is never overwritten', t => {
  const { file, read, run } = setup(t);
  const result = run(demo, '-a', 'codex', '-s', 'codex-1', '--html', file);
  assert.equal(result.status, 0, result.stderr);
  const filtered = read();
  assert.match(filtered, /<strong>195,200<\/strong>/);
  assert.doesNotMatch(filtered, /Claude Code|Kimi Code|OpenCode/);
  const second = run(demo, '--html', file);
  assert.equal(second.status, 1);
  assert.match(second.stderr, /already exists/);
  assert.equal(read(), filtered);
});

test('an empty input gets a clear empty state without invalid numbers', t => {
  const { dir, file, read, run } = setup(t);
  const result = run(dir, '--html', file);
  assert.equal(result.status, 0, result.stderr);
  assert.match(read(), /No matching sessions/);
  assert.doesNotMatch(read(), /NaN|Infinity/);
  assert.doesNotMatch(renderReport([session('codex', {})]), /NaN|Infinity/);
});

test('conflicting output modes, missing IDs and invalid filenames leave no report', t => {
  const { file, run } = setup(t);
  for (const option of ['--json', '--verbose', '--list-agents']) {
    const result = run(demo, '--html', file, option);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /cannot be combined/);
  }
  assert.equal(run(demo, '--html', file, '-s', 'missing').status, 1);
  assert.equal(run(demo, '--html', file + '.txt').status, 1);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(file + '.txt'), false);
});

test('offline totals and output stay identical when log discovery order changes', () => {
  const sessions = [
    session('codex', { input: 26640, output: 6400, cacheRead: 64560 }),
    session('claude-code', { input: 26400, output: 8280, cacheWrite: 8100 }),
    session('codex', { input: 53280, output: 12800, cacheRead: 129120 }),
    session('opencode', { input: 38600, output: 10200, cacheRead: 74200 }),
    session('claude-code', { input: 52800, output: 16560, cacheWrite: 8100 }),
  ];
  const reversed = sessions.slice().reverse();
  assert.deepEqual(summarize(sessions), summarize(reversed));
  assert.equal(renderReport(sessions), renderReport(reversed));
  for (const agent of ['codex', 'opencode']) {
    assert.throws(() => renderReport([
      session('codex', { input: Number.MAX_SAFE_INTEGER }), session(agent, { output: 1 }),
    ]), /Unsafe token total/);
  }
});

function buildPublicDemo(t) {
  const { dir } = setup(t);
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/portfolio-demo.cjs')], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('public demo uses the checked-in sample even when the working directory changes', t => {
  const html = buildPublicDemo(t);
  const sample = fs.readFileSync(path.join(root, 'docs/synthetic-report.html'), 'utf8');
  const panels = html => html.slice(html.indexOf('<div class="views">'), html.indexOf('<footer>'));
  assert.ok(panels(sample).includes('14 of 15 known outcomes succeeded'));
  assert.equal(panels(html), panels(sample));
  assert.match(html, /href="agent-trace-sample.html" download="agent-trace-sample.html"/);
  assert.match(html, /Six synthetic sessions.*六个合成会话/);
  assert.doesNotMatch(html, /<script|<iframe|<form|Synthetic request|Synthetic failure/i);
  assert.doesNotMatch(sample, /https?:|<nav|<aside|<details|<script|href=|Serennity007/i);
});

test('public guidance distinguishes the aggregate from OpenCode and uses the sample rates', t => {
  const html = buildPublicDemo(t);
  assert.match(html, /In All agents,.*6\.6%.*40\.8%.*全部智能体.*6\.6%.*40\.8%/);
  assert.match(html, /For OpenCode alone,.*8\.1%.*50\.5%.*单看 OpenCode.*8\.1%.*50\.5%/);
  assert.match(html, /main:has\(#pick-4:checked\) \.opencode-tip \{display:block\}/);
  assert.ok(html.includes('for="pick-4">OpenCode</label>'));
  const open = html.split('id="view-4"')[1].split('</section>')[0];
  assert.match(open, /10,200<\/td>\s*<td>8\.1%<\/td><td>\$0\.1530<\/td>\s*<td>50\.5%<\/td>/);
  assert.match(open, /2 of 3 known outcomes succeeded/);
  const { output, cacheRead } = require('../src/pricing').getPricing('opencode');
  assert.ok(html.includes('$' + output + ' per million output tokens'));
  assert.ok(html.includes('$' + cacheRead.toFixed(2) + ' per million cache reads'));
  assert.ok(html.includes('/examples/report-demo/open.json'));
});

test('only the public page offers bilingual author and experiment links with sharing metadata', t => {
  const html = buildPublicDemo(t);
  assert.ok(html.includes('href="https://github.com/Serennity007"'));
  assert.match(html, /Follow Serennity007.*关注 Serennity007/);
  for (const [locale, query] of [['zh-CN', 'zh'], ['en', 'en']]) {
    assert.ok(html.includes(`lang="${locale}" href="rank-lab.html?lang=${query}#3"`));
  }
  for (const name of ['og:title', 'og:description', 'og:url', 'og:type']) {
    assert.ok(html.includes(`property="${name}" content="`));
  }
  assert.ok(html.includes('name="description"'));
  assert.ok(html.includes('rel="canonical" href="https://serennity007.github.io/Serennity007-portfolio/agent-trace.html"'));
});
