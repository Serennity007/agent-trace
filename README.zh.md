[English](README.md) · [中文](README.zh.md) · [日本語](README.ja.md) · [Français](README.fr.md) · [Español](README.es.md) · [العربية](README.ar.md) · [한국어](README.ko.md) · [Português](README.pt.md) · [Русский](README.ru.md) · [Deutsch](README.de.md)

# Agent Trace

在本机比较 **Codex、Claude Code、Kimi Code 和 OpenCode** 的 Token 用量、估算费用和工具调用失败情况。可以直接看终端摘要、导出 JSON 供脚本分析，或生成中英文离线 HTML 报告。无需 API 密钥。

[首次运行](docs/first-run.md) · [支持的日志](#支持的日志) · [估算费率](src/pricing.js) · [更新记录](CHANGELOG.md) · [MIT 许可证](LICENSE)

## 动手试一试

**[在线体验](https://serennity007.github.io/Serennity007-portfolio/agent-trace.html)**　无需安装或上传个人日志。页面提供离线 HTML 下载。

**哪类 Token 花费最多？** 在下面的六个合成会话中，输出占 Token 总量的 **6.6%**，占估算费用的 **40.8%**。缓存读取占用量的 67.4%，费用占比为 23.0%。对照两条色带中相同颜色的长度，就能看出用量与费用的差异。

![六个合成会话的 Token 构成、费用占比和各智能体的估算费用](docs/report-zh.png)

选择 **OpenCode**，3 次工具调用中 2 次成功、1 次失败，成功率为 **66.7%**。换回“全部智能体”，成功率是 **14/15 = 93.3%**。未返回结果的调用不计入分母。

[核对失败记录](examples/report-demo/open.json) · [查看全部合成日志](examples/report-demo) · [离线文件源码](docs/synthetic-report.html)

### 生成同一份报告

需要 Git、Node.js 18 或更高版本和 npm。以下命令运行仓库源码，npm 发布版的功能可能有所不同。

```sh
git clone https://github.com/Serennity007/agent-trace.git
cd agent-trace
npm ci --ignore-scripts
node bin/cli.js examples/report-demo --html report.html
```

打开 `report.html` 后，可筛选智能体或打印当前视图。底部图表始终保留本次导出的全部智能体，方便比较。每次导出请使用新文件名。安装依赖可能需要联网，运行样例只读取随附的合成日志，打开报告无需联网。

## 核对样例结果

在上一步的源码目录中运行以下命令。

```sh
node bin/cli.js examples/report-demo --top 3
node bin/cli.js examples/report-demo -a opencode --json
node bin/cli.js examples/report-demo -a codex -s codex-1 --html one-session.html
```

| 核对项 | 预期结果 |
| --- | --- |
| 终端汇总 | 6 个会话、11 条消息、15 次工具调用、1,233,900 个 Token，估算总费用 2.4181 美元 |
| 估算费用最高的会话 | `codex-2`，292,800 个 Token，估算费用 0.6339 美元 |
| OpenCode 的 JSON 输出 | `synthetic-open` 共调用 3 次工具，其中 `test` 失败 1 次，可查看 `toolUsage.test.failed` |
| 筛选后的 HTML | 仅有 `codex-1`，195,200 个 Token，估算费用 0.4226 美元 |

## 支持的日志

把 `examples/report-demo` 替换为保留下表目录结构的日志根目录。指定目录后，只在该目录下查找会话。省略目录时，程序会自动查找用户主目录中的默认位置。

| 智能体参数 | 默认根目录 | 根目录内的文件结构 |
| --- | --- | --- |
| `-a codex` | `~/.codex/sessions/` | `年/月/日/*.jsonl` |
| `-a claude-code` | `~/.claude/projects/` | `项目/*.jsonl` |
| `-a kimi-code` | `~/.kimi-code/sessions/` | `工作区/会话/state.json` 和 `工作区/会话/agents/*/wire.jsonl` |
| `-a opencode` | `~/.local/share/opencode/` 或 `~/.opencode/sessions/` | 1.2 之前的 `storage/{session,message,part}/` 目录树，或含 `messages`、`turns` 数组之一的单层 JSON 文件 |

检测到 OpenCode 的 SQLite 数据库 `opencode.db` 时，程序会发出警告，只统计可读取的 JSON。若预期有会话却得到空结果，请先核对根目录和文件格式。

## 选择输出方式

| 需求 | 用法 |
| --- | --- |
| 查看估算费用排名 | `-n, --top <数量>` 只控制终端的排名条数，默认 5 条 |
| 定位具体会话 | `-s, --session <ID>` 选择会话，可用 `-a, --agent <名称>` 指定解析器 |
| 检查对话和时间线 | `-v, --verbose` 展示对话预览及活跃时段，与 JSON 同用时会增加时间线 |
| 供脚本处理 | `-j, --json` 在单会话时输出对象，多会话时输出数组，无会话时输出 `[]`。诊断信息写入标准错误流 |
| 保存汇总报告 | `--html <文件名>` 新建 `.html` 或 `.htm` 文件。请与 JSON、详细输出和智能体列表选项分开使用 |
| 保留空会话 | `--all` |
| 查看帮助、智能体列表及版本 | `--help`、`--list-agents`、`--version` |

要使用 [npm 发布版](https://www.npmjs.com/package/@liangzhengtao/agent-trace)，可先运行 `npx @liangzhengtao/agent-trace --help` 核对可用参数。上面的示例直接运行本地源码。

## 如何理解统计结果

- **费用**按智能体的[内置美元费率](src/pricing.js)估算，与具体模型的价格和实际账单可能有差异。Claude Code 的同一回复分段写入时，程序按回复 ID 合并用量记录。参见[原问题排查](https://gist.github.com/Serennity007/f9db445d4b6b2d913a5b7a64b8fe68bc)和[当前统计规则](docs/first-run.md)。
- **工具调用**分开统计明确失败和未匹配到结果的调用。成功率只计入结果已知的调用。所有结果都未知时，JSON 返回 `null`。平均耗时仅统计有计时记录的调用，单位为秒。
- **分享前**请检查报告内容。HTML 保留智能体名称、汇总计数和估算费用。JSON 与终端输出可能包含会话 ID 和工具名。详细模式还可能展示对话片段。

## 测试与贡献

```sh
npm test
node --test test/report.test.cjs
```

第一条命令运行完整测试。第二条只运行[离线报告测试](test/report.test.cjs)，检查筛选、费用汇总、空输入、隐私和防覆盖行为。在持续集成环境安装依赖后，用随附的合成样例执行这些检查。运行环境没有会话记录时，空结果无法说明实际费用。

[持续集成配置](.github/workflows/ci.yml) · [贡献指南](CONTRIBUTING.md) · [报告安全问题](SECURITY.md)

**继续探索**　[关注 Serennity007](https://github.com/Serennity007)，查看智能体实验与工具更新。也可以试试 [MurmurBay](https://serennity007.github.io/murmurbay/)，用同一随机种子重放一次传言传播。
