'use strict';

// Build a public page exclusively from the checked-in synthetic example.
// Keep site navigation and links out of exports made from a user's own data.
const fs = require('node:fs');
const path = require('node:path');

const author = 'https://github.com/Serennity007';
const repo = author + '/agent-trace';
const bilingual = (en, zh) => `<span lang="en">${en}</span><span lang="zh-CN">${zh}</span>`;
const sample = fs.readFileSync(path.join(__dirname, '../docs/synthetic-report.html'), 'utf8');
const page = 'https://serennity007.github.io/Serennity007-portfolio/agent-trace.html';
const title = 'Agent Trace · 6.6% of tokens, 40.8% of estimated cost?';
const description = 'Explore six synthetic coding sessions. Compare output costs and tool failures across four agents. 六个合成会话，比较四种智能体的费用和工具调用结果。无需上传日志。';
const head = `<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${page}">
<meta property="og:type" content="website">
<meta property="og:url" content="${page}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta name="twitter:card" content="summary">`;
const rules = `
.demo {display:flex;align-items:center;justify-content:space-between;gap:12px 24px;background:#e3eee6;color:#184336;border-radius:12px;margin:20px 0 0;padding:16px 20px;font-size:14px}
.demo strong {display:block;margin-bottom:4px;font-size:15px}
.actions {display:flex;flex:none;flex-direction:column;gap:10px;align-items:center}
.actions a,.next a {color:var(--green);font-weight:600;text-underline-offset:3px}
.actions .download {background:var(--green);color:#fff;padding:10px 15px;text-decoration:none;border-radius:9px}
.actions .download:hover {background:#123f34}
.opencode-tip {display:none}
main:has(#pick-4:checked) .overview-tip {display:none}
main:has(#pick-4:checked) .opencode-tip {display:block}
.next {margin:20px 0 0;font-size:15px}
.source {display:flex;flex-wrap:wrap;gap:8px 22px;border-top:1px solid var(--rule);margin-top:18px;padding:18px 0;font-size:14px}
.source a,details a {color:#12654f;text-underline-offset:3px;font-weight:600}
details {font-size:14px;margin-top:18px;color:#26493d}
summary {cursor:pointer;font-weight:600}
details p {max-width:72ch;margin:8px 0}
a:focus-visible,summary:focus-visible {outline:3px solid #2d6e9b;outline-offset:4px}
@media(max-width:690px){
  .demo {padding:13px;display:block;margin-top:14px}
  .actions {flex-direction:row;flex-wrap:wrap;margin-top:10px;gap:10px 16px;font-size:13px}
  .actions .download {padding:8px 12px}
}
@media print{.demo,.source,.next,details{display:none}}
`;
const intro = `<aside class="demo"><div>
<strong>${bilingual('Interactive sample · Six synthetic sessions', '交互样例 · 六个合成会话')}</strong>
<div class="overview-tip">${bilingual('In All agents, output accounts for 6.6% of tokens and 40.8% of estimated cost. Select OpenCode. How many of its three tool calls failed?', '在“全部智能体”中，输出占 Token 用量的 6.6%，占估算费用的 40.8%。切换到 OpenCode，看看 3 次工具调用中有几次失败。')}</div>
<div class="opencode-tip">${bilingual('For OpenCode alone, output accounts for 8.1% of tokens and 50.5% of estimated cost. Check Tool calls for the failure count, then open the sample JSON below to identify the call.', '单看 OpenCode，输出占用量的 8.1%，占估算费用的 50.5%。在“工具调用”中看失败次数，再打开下方的样例 JSON 核对是哪次调用。')}</div></div>
<div class="actions"><a class="download" href="agent-trace-sample.html" download="agent-trace-sample.html">${bilingual('Download offline HTML ↓', '下载离线报告 ↓')}</a>
<a href="${author}">${bilingual('Follow Serennity007 ↗', '关注 Serennity007 ↗')}</a></div></aside>`;
const links = `<details><summary>${bilingual('Why does output cost so much?', '为什么输出的费用占比更高？')}</summary>
<p>${bilingual('All agents combined produced 81,180 of 1,233,900 tokens, costing $0.9870 out of $2.4181. The sample prices output tokens higher than cache reads. For example, OpenCode uses $15 per million output tokens and $0.30 per million cache reads.', '全部智能体合计使用 1,233,900 个 Token，其中输出 81,180 个。总费用估算为 2.4181 美元，其中输出占 0.9870 美元。样例对输出的定价高于缓存读取。以 OpenCode 为例，每百万 Token 的输出和缓存读取分别按 15 美元和 0.30 美元计算。')}</p></details>
<details><summary>${bilingual('Which OpenCode call failed, and how can I check?', 'OpenCode 哪次调用失败了？如何核对？')}</summary>
<p>${bilingual('OpenCode reports two successes and one failure. Look for the test call in the synthetic JSON. Exported reports omit tool names and message text.', 'OpenCode 有两次成功、一次失败。在合成 JSON 中查看 test 调用即可核对。离线报告省略工具名称和消息正文。')}</p>
<a href="${repo}/blob/main/examples/report-demo/open.json">${bilingual('Inspect the sample JSON ↗', '检查样例 JSON ↗')}</a></details>
<p class="next"><a lang="en" href="rank-lab.html?lang=en#3">Next experiment · Can the winner change when the original scores stay fixed? →</a><a lang="zh-CN" href="rank-lab.html?lang=zh#3">下一个实验 · 原始分没变，为什么第一名换了？→</a></p>
<nav class="source" aria-label="Resources / 项目资料">
<a href="index.html#focus-agent-trace">${bilingual('← Portfolio', '← 返回作品集')}</a>
<a href="${repo}">GitHub</a>
<a href="${repo}/blob/main/docs/first-run.md">${bilingual('Reproduce the report', '复现报告')}</a>
<a href="${repo}/tree/main/examples/report-demo">${bilingual('Synthetic logs', '合成日志')}</a>
<a href="${repo}/blob/main/src/pricing.js">${bilingual('Price assumptions', '估算费率')}</a>
</nav>`;

const sampleTitle = '<title>Agent Trace · Usage report / 用量报告</title>';
for (const marker of [sampleTitle, '</style>', '</header>', '</footer>', '1,233,900', '14 of 15 known outcomes succeeded',
  '81,180', '$2.4181', '$0.9870', '6.6%', '40.8%', 'for="pick-4">OpenCode</label>', '8.1%', '50.5%', '2 of 3 known outcomes succeeded']) {
  if (!sample.includes(marker)) throw new Error('Check demo markup and interpretation before publishing');
}
process.stdout.write(sample
  .replace(sampleTitle, head)
  .replace('</style>', rules + '</style>')
  .replace('</header>', '</header>\n' + intro)
  .replace('</footer>', '</footer>\n' + links));
