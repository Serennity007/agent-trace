# First run / 第一次使用

Use Node.js 18+ and npm. This source checkout includes unreleased directory/JSON fixes. Dependency installation needs network access; the invented fixture needs no personal logs or API key.

以下使用当前源码与合成样本，需要 Node.js 18+ 和 npm。安装依赖需要网络，分析样例不需要个人日志或密钥。源码修复尚未发布到 npm。

```sh
git clone https://github.com/Serennity007/agent-trace.git
cd agent-trace
npm ci --ignore-scripts
node bin/cli.js examples/session-demo -a opencode --json
```

Expect one JSON object with `session = "synthetic-demo"`, 100 input tokens, 50 output tokens and one `read_file` tool call. This is invented data, not a usage or billing record.

成功时 `session` 为 `synthetic-demo`，输入/输出 token 为 100/50，含一次 `read_file` 调用。人工样本不代表真实使用或账单。

An explicit directory limits discovery to that directory. OpenCode reads JSON files directly inside it; Claude Code expects project subdirectories and Codex year/month/day subdirectories. Without a directory, the command discovers supported personal-session locations. Cost estimates use built-in rates, not actual bills or verified current model prices.

传目录时只查该目录，不回退个人会话。OpenCode 直接读取目录内 JSON；Claude Code、Codex 等保留各自目录层级。省略目录才自动查找个人会话位置。成本使用内置费率估算，不等于账单或已核验的当前模型价格。

`--json` emits one document: an object for one session, an array for multiple sessions, `[]` for no sessions. Diagnostics use stderr. Invalid directories and absent `-s` selections fail with nonzero exit codes. JSON includes all matched sessions; `--top` controls only the terminal summary.

`--json` 单会话输出对象、多会话输出数组、无会话输出 `[]`；诊断写入 stderr。目录无效或 `-s` 找不到会话时非零退出。JSON 包含全部匹配会话，`--top` 只控制终端汇总。

## Offline report / 离线报告

From a checkout containing the new `--html` option, run the following after installing dependencies. Use a fresh filename each time.

在含有 `--html` 参数的源码目录安装依赖后运行以下命令。每次导出请换一个新文件名。

```sh
node bin/cli.js examples/report-demo --html usage.html
node bin/cli.js examples/report-demo -a codex -s codex-1 --html one-session.html
```

Open the files in a browser. The full sample has six sessions across four agents and 1,233,900 tokens. The filtered sample has one Codex session and 195,200 tokens. Use `-a` and `-s` to narrow the report, or `--all` to include empty sessions. The terminal option `--top` does not limit exports. Use a new `.html` or `.htm` file. Use `--json`, `--verbose` and `--list-agents` separately from `--html`.

浏览器中，第一份报告应显示 4 种工具、6 个会话、1,233,900 个 Token。第二份只显示一个 Codex 会话，合计 195,200 个 Token。可用 `-a`、`-s` 筛选，用 `--all` 保留空会话。`--top` 仅影响终端汇总。导出使用新的 `.html` 或 `.htm` 文件，`--html` 不能与 `--json`、`--verbose` 或 `--list-agents` 同用。

HTML includes agent names and aggregate statistics. Session IDs, messages, file paths, tool names and tool arguments are omitted. Only calls explicitly marked as failed are counted as failures. Codex cumulative totals replace earlier estimates. If only per-turn deltas are available, each is counted once as recorded. Duplicate events without unique IDs may inflate totals.

HTML 仅包含智能体名称和汇总统计，省略会话 ID、消息、文件路径、工具名称和参数。失败次数只统计明确标记为失败的调用。Codex 有效的累计值会替换此前的统计，只有增量时则逐条相加。缺少唯一标识时，重复写入的增量可能导致高估。

## Reading the numbers / 如何核对统计

In the full example, output accounts for 81,180 of 1,233,900 tokens (6.6%) and $0.9870 of $2.4181 in estimated cost (40.8%). The two bars use the same colors. Each uses its own total as the denominator. A dash indicates a zero denominator.

在完整样例中，输出占 81,180 / 1,233,900 个 Token（6.6%），对应的估算费用占 0.9870 / 2.4181 美元（40.8%）。两条色带中相同颜色代表同一类别。分母为零时，占比显示为横线。

For Claude Code, updates with the same response ID replace only the valid fields they contain. Entries without an ID count independently. Invalid counts are ignored, so incomplete logs can understate usage.

Claude Code 的同一条回复分段写入时，按回复 ID 保留各字段最后一次有效的值。没有 ID 的记录分别计入。无效计数会被忽略，日志不完整时可能低估用量。

Tool success rates use only known outcomes. In JSON, `count` includes every call, `failed` counts explicit failures, and `unresolved` counts calls with no known outcome. If none are resolved, `successRate` is `null` and the terminal shows `N/A`. Durations are seconds. A measured zero contributes to the average, while missing times do not. Check `timed` to tell them apart. Legacy flat OpenCode records without a status or error retain their historical success default.

工具成功率只统计结果明确的调用。JSON 中的 `count` 为总次数，`failed` 为失败次数，`unresolved` 为结果未知的次数。如果所有结果都未知，`successRate` 为 `null`，终端显示 `N/A`。耗时单位为秒，平均值只计入有耗时记录的调用（`timed`），包括实测为零的调用。旧版 OpenCode 单文件日志中未标注状态且无错误的调用仍按成功计入。

Run `npm test` for parser, analyzer and CLI checks.

[Six project entrypoints](https://github.com/Serennity007/repo-catalog/blob/main/docs/projects.md) · [Changes](../CHANGELOG.md)
