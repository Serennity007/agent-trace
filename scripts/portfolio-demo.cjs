'use strict';

// Build a public page exclusively from the checked-in synthetic example.
// Keep site navigation and links out of exports made from a user's own data.
const fs = require('node:fs');
const path = require('node:path');

const repo = 'https://github.com/Serennity007/agent-trace';
const bilingual = (en, zh) => `<span lang="en">${en}</span><span lang="zh-CN">${zh}</span>`;
const sample = fs.readFileSync(path.join(__dirname, '../docs/synthetic-report.html'), 'utf8');
const rules = `
.demo {display:flex;align-items:center;justify-content:space-between;gap:12px 24px;background:#e3eee6;color:#184336;border-radius:12px;margin:20px 0 0;padding:16px 20px;font-size:14px}
.demo strong {display:block;margin-bottom:4px;font-size:15px}
.demo a {flex:none;display:block;background:#12654f;color:#fff;padding:10px 15px;font-weight:600;text-decoration:none;border-radius:9px}
.demo a:hover {background:#123f34}
.source {display:flex;flex-wrap:wrap;gap:8px 22px;border-top:1px solid var(--rule);margin-top:18px;padding:18px 0;font-size:14px}
.source a,details a {color:#12654f;text-underline-offset:3px;font-weight:600}
details {font-size:14px;margin-top:18px;color:#26493d}
summary {cursor:pointer;font-weight:600}
details p {max-width:72ch;margin:8px 0}
a:focus-visible,summary:focus-visible {outline:3px solid #2d6e9b;outline-offset:4px}
@media(max-width:690px){.demo {padding:13px;display:block;margin-top:14px}.demo a {display:inline-block;margin-top:10px;padding:8px 12px}}
@media print{.demo,.source,details{display:none}}
`;
const intro = `<aside class="demo"><div>
<strong>${bilingual('Interactive sample · Six synthetic sessions', '交互样例 · 六个合成会话')}</strong>
${bilingual('Compare output tokens (6.6%) with their estimated cost (40.8%). Then select OpenCode to find the failed call.', '输出只占 Token 用量的 6.6%，却占估算费用的 40.8%。切换到 OpenCode，看看有几次工具调用失败。')}</div>
<a href="agent-trace-sample.html" download="agent-trace-sample.html">${bilingual('Download offline HTML ↓', '下载离线报告 ↓')}</a></aside>`;
const links = `<details><summary>${bilingual('Which call failed, and how can I check?', '哪次调用失败了？如何核对？')}</summary>
<p>${bilingual('OpenCode reports two successes and one failure. Look for the test call in the synthetic JSON. Exported reports omit tool names and message text.', 'OpenCode 有两次成功、一次失败。在合成 JSON 中查看 test 调用即可核对。离线报告省略工具名称和消息正文。')}</p>
<a href="${repo}/blob/main/examples/report-demo/open.json">${bilingual('Inspect the sample JSON ↗', '检查样例 JSON ↗')}</a></details>
<nav class="source" aria-label="Resources / 项目资料">
<a href="index.html#focus-agent-trace">${bilingual('← Portfolio', '← 返回作品集')}</a>
<a href="${repo}">GitHub</a>
<a href="${repo}/blob/main/docs/first-run.md">${bilingual('Reproduce the report', '复现报告')}</a>
<a href="${repo}/tree/main/examples/report-demo">${bilingual('Synthetic logs', '合成日志')}</a>
<a href="${repo}/blob/main/src/pricing.js">${bilingual('Price assumptions', '估算费率')}</a>
</nav>`;

for (const marker of ['</style>', '</header>', '</footer>', '1,233,900', '14 of 15 known outcomes succeeded',
  '6.6%', '40.8%', '2 of 3 known outcomes succeeded']) {
  if (!sample.includes(marker)) throw new Error('Check demo markup and interpretation before publishing');
}
process.stdout.write(sample
  .replace('Usage report / 用量报告', 'Interactive sample / 交互样例')
  .replace('</style>', rules + '</style>')
  .replace('</header>', '</header>\n' + intro)
  .replace('</footer>', '</footer>\n' + links));
