# First run / 首次运行

[English guide](../README.md) · [中文指南](../README.zh.md) · [Synthetic logs / 合成日志](../examples/report-demo)

[Open the demo / 在线体验](https://serennity007.github.io/Serennity007-portfolio/agent-trace.html) · Select **Download offline HTML** to save a copy. 中文界面可点“下载离线报告”。 · [HTML source / HTML 源码](synthetic-report.html)

## 1. Run from source / 从源码运行

Use Git, Node.js 18+ and npm. The npm package may lack `--html`. If you already have the source, start at `npm ci`. Installation may require network access. All examples below use synthetic logs.

需要 Git、Node.js 18 或更高版本及 npm。npm 发布版可能没有 `--html` 参数。如已有这份源码，从 `npm ci` 开始。安装依赖可能需要联网，以下样例均使用合成日志。

```sh
git clone https://github.com/Serennity007/agent-trace.git
cd agent-trace
npm ci --ignore-scripts
node bin/cli.js examples/session-demo -a opencode --json
```

Check for a single JSON object with `session` set to `synthetic-demo`, 100 input tokens, 50 output tokens and one `read_file` call.

应输出一个 JSON 对象。会话 ID 为 `synthetic-demo`，输入 100 个 Token，输出 50 个 Token，调用 `read_file` 一次。

## 2. Compare two exports / 对比两份报告

```sh
node bin/cli.js examples/report-demo --html usage.html
node bin/cli.js examples/report-demo -a codex -s codex-1 --html one-session.html
```

Open both files in a browser. The language switch is at the top right. Each export requires a new filename. / 用浏览器分别打开这两份文件，右上角可切换语言。每次导出请换一个新文件名。

| File / 文件 | Agents / 智能体 | Sessions / 会话 | Tokens | Estimated USD / 估算美元费用 |
| --- | --- | --- | --- | --- |
| `usage.html` | 4 | 6 | 1,233,900 | 2.4181 |
| `one-session.html` | Codex | 1 | 195,200 | 0.4226 |

In the full report, output accounts for 81,180 tokens (6.6%) and an estimated $0.9870 (40.8%). The two bars use the same colors but different denominators. A dash indicates a zero denominator. The [rates](../src/pricing.js) are built-in estimates.

完整报告中，输出占 81,180 个 Token（6.6%），估算费用为 0.9870 美元（40.8%）。两条色带颜色相同，分母分别为总用量和估算总费用。分母为零时显示横线。[内置费率](../src/pricing.js)仅供估算。

## 3. Inspect one failure / 定位一次失败

Select OpenCode in the HTML report. It has 2 successes out of 3 known outcomes (66.7%). All agents combined have 14 out of 15 (93.3%). Unresolved calls are excluded. A dash means that no results are known.

在 HTML 报告里选择 OpenCode，已知结果中 2 次成功、1 次失败，成功率为 66.7%。全部智能体合计 14 次成功、1 次失败，成功率为 93.3%。未返回结果的调用不计入分母，没有已知结果时显示横线。

```sh
node bin/cli.js examples/report-demo -a opencode --json
```

Look for `toolUsage.test.failed` equal to 1. In the [source fixture](../examples/report-demo/open.json), the `test` call reports an error. The HTML summary omits tool names. JSON includes identifiers and tool names, and `--verbose` can include message previews. Check the contents before sharing.

检查 `toolUsage.test.failed` 是否为 1。[样例源文件](../examples/report-demo/open.json)中，`test` 调用报告了错误。HTML 汇总省略工具名，JSON 包含标识符和工具名，`--verbose` 可能包含消息预览。分享前请检查内容。

## Working with your logs / 使用自己的日志

- Pass a [supported root](../README.md#supported-logs) explicitly to limit discovery. Omitting the directory searches the default home locations. OpenCode SQLite files only trigger a warning. / 显式传入[日志根目录](../README.zh.md#支持的日志)可限定查找范围。省略目录会查找用户主目录下的默认位置。OpenCode 的 SQLite 数据库只触发警告。
- JSON returns one object for one session, an array for many, or `[]` for none. Diagnostics go to stderr. Invalid directories and missing `-s` selections fail. `--top` only changes terminal rankings. / JSON 在单会话时返回对象，多会话时返回数组，无会话时返回 `[]`。诊断信息写入标准错误流。目录无效或找不到指定会话时，命令以非零状态退出。`--top` 只影响终端排名。
- Claude Code keeps the latest valid value of each usage field per response ID. Codex cumulative snapshots replace earlier estimates. Repeated increments without IDs can overstate usage. Invalid counters are ignored and can lead to underestimates. / Claude Code 按回复 ID 保留各字段最后一次有效值。Codex 的有效累计快照会替换此前估计。缺少标识的重复增量可能高估用量，忽略无效计数可能低估用量。
- Tool success rates use known outcomes. `count` includes all calls, `failed` counts explicit failures and `unresolved` counts unknown outcomes. If none are known, `successRate` is `null`. Only `timed` calls contribute to the average in seconds, including measured zeroes. Legacy flat OpenCode entries with no status or error default to success. / 工具成功率只计入已知结果。`count` 为总次数，`failed` 为明确失败次数，`unresolved` 为未知次数。结果全部未知时，`successRate` 为 `null`。只有已计时的调用（`timed`）才参与平均耗时计算，单位为秒，实测零秒也计入。旧版单层 OpenCode 日志中，缺少状态且无报错的调用默认视为成功。

## Updating the sample / 更新样例

If the report layout, rates or fixtures change, generate a fresh file with the full `examples/report-demo` command above. Review it, replace `docs/synthetic-report.html` with that file and run `npm test`. Use only the bundled fixtures.

修改报告布局、费率或样例后，按上面的完整导出命令重新生成文件。检查后用它替换 `docs/synthetic-report.html`，再运行 `npm test`。示例文件只使用仓库自带的合成日志。

### Publishing the portfolio example / 发布作品集样例

Run `node scripts/portfolio-demo.cjs` in the source checkout. Save its UTF-8 output as `agent-trace.html` and copy `docs/synthetic-report.html` beside it as `agent-trace-sample.html`. Publish both together in the portfolio root after verifying the sample against the bundled fixtures. Personal reports must stay separate.

在源码目录运行 `node scripts/portfolio-demo.cjs`，将 UTF-8 输出保存为 `agent-trace.html`，将 `docs/synthetic-report.html` 复制为同目录下的 `agent-trace-sample.html`。核对合成样例后，将这两个文件一起放在作品集根目录。不要使用个人会话报告。
