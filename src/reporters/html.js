'use strict';

const { SessionAnalyzer } = require('../analyzers/session');
const { readFileSync } = require('node:fs');
const path = require('node:path');

// Only fixed labels and validated numbers can reach the HTML. Raw session IDs,
// paths, tool names, errors, arguments and chat messages stay out of the file.
const AGENTS = new Map([
  ['claude-code', 'Claude Code'], ['codex', 'Codex'],
  ['kimi-code', 'Kimi Code'], ['opencode', 'OpenCode'],
]);
const BUCKETS = ['input', 'output', 'cacheRead', 'cacheWrite'];
const LABELS = [
  ['Uncached input', '普通输入'], ['Output', '输出'],
  ['Cache reads', '缓存读取'], ['Cache writes', '缓存写入'],
];

function totals() {
  return {
    sessions: 0, messages: 0, calls: 0, failed: 0, unresolved: 0, tokens: 0, cost: 0,
    usage: BUCKETS.map(() => ({ tokens: 0, cost: 0 })),
  };
}

function add(target, row) {
  for (const key of ['sessions', 'messages', 'calls', 'failed', 'unresolved', 'tokens', 'cost']) {
    target[key] += row[key];
  }
  row.usage.forEach((item, i) => {
    target.usage[i].tokens += item.tokens;
    target.usage[i].cost += item.cost;
  });
}

function summarize(sessions) {
  const combined = totals();
  const agents = new Map();
  for (const session of sessions) {
    const agent = session.agentName;
    if (!AGENTS.has(agent)) throw new Error('Unsupported agent in usage report');
    const tokens = {};
    for (const key of BUCKETS) {
      const value = session.totalTokens?.[key] ?? 0;
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error('Expected non-negative integer token counts');
      }
      tokens[key] = value;
    }
    if (!agents.has(agent)) agents.set(agent, { agent, ...totals() });
    const row = agents.get(agent);
    row.sessions++;
    row.messages += session.messages.length;
    row.calls += session.toolCalls.length;
    for (const call of session.toolCalls) {
      if (call.success === false) row.failed++;
      else if (call.success !== true) row.unresolved++;
    }
    BUCKETS.forEach((key, i) => {
      row.usage[i].tokens += tokens[key];
      row.tokens += tokens[key];
    });
    if (!Number.isSafeInteger(row.tokens)) throw new Error('Unsafe token total in usage report');
  }
  // Price each agent's integer totals once, then combine in a stable order.
  // This avoids floating-point drift when discovery order changes.
  const rows = [...agents.values()].sort((a, b) => a.agent.localeCompare(b.agent));
  for (const row of rows) {
    const totalTokens = Object.fromEntries(BUCKETS.map((key, i) => [key, row.usage[i].tokens]));
    const parts = SessionAnalyzer.getCostBreakdown({ agentName: row.agent, totalTokens });
    row.usage = [parts.input, parts.output, parts.cache.read, parts.cache.write];
    row.cost = parts.total.cost;
    add(combined, row);
  }
  if (!Number.isSafeInteger(combined.tokens)) throw new Error('Unsafe token total in usage report');
  rows.sort((a, b) => b.cost - a.cost);
  return { combined, rows };
}

const num = n => n.toLocaleString('en-US');
const money = n => n === 0 ? '$0.00' : n < 0.0001 ? '&lt;$0.0001' : '$' + n.toFixed(4);
const pct = (n, d) => d > 0 ? (100 * n / d).toFixed(1) : '0.0';
const t = (en, zh) => `<span lang="en">${en}</span><span lang="zh-CN">${zh}</span>`;
const marker = i => `<i class="dot c${i}" aria-hidden="true"></i>`;

function panel(data, index) {
  // Weight by calls with known outcomes, never by agent or by session.
  const known = data.calls - data.unresolved;
  const passed = known - data.failed;
  const rate = known ? pct(passed, known) + '%' : '—';
  const outcomes = known
    ? t(`${num(passed)} of ${num(known)} known outcomes succeeded`, `已知结果 ${num(known)} 次，成功 ${num(passed)} 次`)
    : t('No known outcomes', '暂无已知结果');
  const metrics = [
    [t('Estimated cost', '估算费用'), money(data.cost), 'USD'],
    ['Tokens', num(data.tokens), t('Includes cache', '包含缓存')],
    [t('Sessions', '会话'), num(data.sessions), num(data.messages) + ' ' + t('messages', '条消息')],
    [t('Tool calls', '工具调用'), num(data.calls), num(data.failed) + ' ' + t('failed', '次失败') +
      ' · ' + num(data.unresolved) + ' ' + t('unresolved', '次无结果')],
  ];
  const bar = (key, label) => {
    const segments = data.usage.map((bucket, i) =>
      `<i class="c${i}" style="flex-grow:${data[key] ? bucket[key] / data[key] : 0}"></i>`).join('');
    return `<div class="split"><span>${label}</span><div class="stack" aria-hidden="true">${segments}</div></div>`;
  };
  const rows = data.usage.map((bucket, i) => `
    <tr><th scope="row">${marker(i)}${t(...LABELS[i])}</th><td>${num(bucket.tokens)}</td>
    <td>${data.tokens ? pct(bucket.tokens, data.tokens) + '%' : '—'}</td><td>${money(bucket.cost)}</td>
    <td>${data.cost ? pct(bucket.cost, data.cost) + '%' : '—'}</td></tr>`).join('');
  return `<section class="panel" id="view-${index}" aria-labelledby="label-${index}">
    <div class="metrics">${metrics.map(([label, value, note]) =>
      `<div><div class="caption">${label}</div><strong>${value}</strong><div class="note">${note}</div></div>`).join('')}</div>
    <div class="outcomes"><span>${t('Tool success', '工具成功率')} <b>${rate}</b></span> ${outcomes}</div>
    <div class="sheet"><h2>${t('Token and cost breakdown', 'Token 与费用构成')}</h2>
    ${bar('tokens', 'Tokens')}${bar('cost', t('Est. cost', '估算费用'))}
    <table><thead><tr><th>${t('Category', '类别')}</th><th>Tokens</th><th>${t('Token %', '用量占比')}</th>
    <th>${t('Est. cost', '估算费用')}</th><th>${t('Cost %', '费用占比')}</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function renderReport(sessions) {
  const { combined, rows } = summarize(sessions);
  const views = [combined, ...rows];
  const selector = views.map((row, i) =>
    `<input type="radio" class="choice" id="pick-${i}" name="agent" aria-controls="view-${i}" ${i ? '' : 'checked'}>
    <label id="label-${i}" for="pick-${i}">${i ? AGENTS.get(row.agent) : t('All agents', '全部智能体')}</label>`).join('');
  const rules = views.map((_, i) => `#pick-${i}:checked ~ #view-${i}{display:block}`).join('');
  const chart = rows.map(row => `<div class="bar-row">
    <strong>${AGENTS.get(row.agent)}</strong><div class="track" aria-hidden="true">
      <div class="fill" style="width:${pct(row.cost, combined.cost)}%"></div></div>
    <b>${money(row.cost)}</b><span class="share">${combined.cost ? pct(row.cost, combined.cost) + '%' : '—'}</span></div>`).join('');
  const style = readFileSync(path.join(__dirname, 'report.css'), 'utf8');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent Trace · Usage report / 用量报告</title>
<style>${style}\n${rules}</style></head>
<body><main>
<input class="toggle" id="language" type="checkbox" aria-label="中文 / English">
<header><div class="wordmark"><i aria-hidden="true"></i>agent-trace</div>
<label for="language">${t('中文', 'English')}</label></header>
<article>
<h1>${t('Agent usage', '智能体用量')}</h1>
${combined.sessions ? `<div class="views">${selector}${views.map(panel).join('')}</div>
<section class="sheet"><h2>${t('Cost across all agents', '各智能体费用对比')}</h2>
${chart}</section>` : `<div class="sheet">${t('No matching sessions. Check the input directory, agent and log format.', '没有匹配的会话。请检查输入目录、智能体类型与日志格式。')}</div>`}
<footer>${t('Costs use built-in USD rates and may differ from invoices. Each row groups sessions by agent. Only counts, estimated costs and agent labels are included.', '费用按内置美元费率估算，与实际账单可能有差异。报告只包含按智能体汇总的计数、费用估算和智能体名称。')}</footer>
</article></main></body></html>\n`;
}

module.exports = { renderReport, summarize };
