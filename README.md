[English](README.md) · [中文](README.zh.md) · [日本語](README.ja.md) · [Français](README.fr.md) · [Español](README.es.md) · [العربية](README.ar.md) · [한국어](README.ko.md) · [Português](README.pt.md) · [Русский](README.ru.md) · [Deutsch](README.de.md)

# Agent Trace

Compare token usage, estimated cost and tool failures across **Codex, Claude Code, Kimi Code and OpenCode**. Analyze local session files in the terminal, export JSON for a script or open a bilingual HTML report. No API key required.

[First run](docs/first-run.md) · [Supported logs](#supported-logs) · [Pricing assumptions](src/pricing.js) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

## Try the report

**[Open the interactive demo](https://serennity007.github.io/Serennity007-portfolio/agent-trace.html)** · No setup or personal logs. Download the standalone HTML from the demo.

**What costs the most?** In the six synthetic sessions below, output accounts for just **6.6% of tokens** and **40.8% of estimated cost**. Cache reads account for 67.4% of tokens and 23.0% of cost. Match the colors across the two bars to see why volume and spending differ.

![Six synthetic sessions with token and cost shares by category and estimated cost by agent](docs/report-en.png)

Choose **OpenCode**. Two of its three calls succeeded (**66.7%**). Switch back to **All agents** and the rate becomes **14/15 = 93.3%**. Calls without a known outcome stay out of the denominator.

[Check the failed call](examples/report-demo/open.json) · [Inspect all six logs](examples/report-demo) · [Offline HTML source](docs/synthetic-report.html)

### Generate the same report

Use Git, Node.js 18+ and npm. These commands run the repository version, which may have features the npm package lacks.

```sh
git clone https://github.com/Serennity007/agent-trace.git
cd agent-trace
npm ci --ignore-scripts
node bin/cli.js examples/report-demo --html report.html
```

Open `report.html` in a browser. Select an agent, switch between English and Chinese, or print the current view. The bottom chart keeps all agents in the export for comparison. Use a new filename on each run. Installation may require a network connection. The sample reads only the bundled fixtures and the report has no external dependencies.

## Reproduce the results

Run these commands from the checkout above.

```sh
node bin/cli.js examples/report-demo --top 3
node bin/cli.js examples/report-demo -a opencode --json
node bin/cli.js examples/report-demo -a codex -s codex-1 --html one-session.html
```

| Check | Expected result |
| --- | --- |
| Terminal summary | 6 sessions, 11 messages, 15 tool calls, 1,233,900 tokens and $2.4181 estimated total |
| Highest estimated cost | `codex-2` with 292,800 tokens and $0.6339 |
| OpenCode JSON | `synthetic-open` has one failed `test` call out of three total calls. Check `toolUsage.test.failed`. |
| Filtered HTML | Only `codex-1`, with 195,200 tokens and $0.4226 |

## Supported logs

Replace `examples/report-demo` with a directory that preserves the layout below. Pass the directory explicitly to limit discovery to that location. Omitting it searches the supported locations in your home directory.

| Agent flag | Default root | Layout inside the root |
| --- | --- | --- |
| `-a codex` | `~/.codex/sessions/` | `year/month/day/*.jsonl` |
| `-a claude-code` | `~/.claude/projects/` | `project/*.jsonl` |
| `-a kimi-code` | `~/.kimi-code/sessions/` | `workspace/session/state.json` and `workspace/session/agents/*/wire.jsonl` |
| `-a opencode` | `~/.local/share/opencode/` or `~/.opencode/sessions/` | Pre-1.2 `storage/{session,message,part}/` tree or flat JSON files with `messages` or `turns` |

OpenCode SQLite databases (`opencode.db`) trigger a warning. Only JSON exports contribute to the totals. If you expected sessions and see none, check the root and file format before interpreting costs.

## Choose an output

| Task | Option |
| --- | --- |
| Rank the most expensive sessions | `-n, --top <count>` changes the terminal ranking only. The default is 5. |
| Inspect a session | `-s, --session <id>` selects a session. Use `-a, --agent <name>` to restrict the parser. |
| Inspect messages and timing | `-v, --verbose` shows conversation previews and active periods, or adds a timeline to JSON. |
| Feed a script | `-j, --json` returns one object for one session, an array for many, or `[]` for none. Diagnostics use stderr. |
| Save an aggregate report | `--html <file>` writes a new `.html` or `.htm` file. Run separately from JSON, verbose output and agent listing. |
| Include empty sessions | `--all` |
| Check available options | `--help`, `--list-agents`, `--version` |

For the [published CLI](https://www.npmjs.com/package/@liangzhengtao/agent-trace), check the installed version's flags with `npx @liangzhengtao/agent-trace --help`. The examples above run the local checkout.

## Interpreting a report

- **Costs** use [built-in USD estimates](src/pricing.js) per agent. Model rates and actual invoices can differ. Repeated Claude Code usage records are reconciled by response ID. See the [original investigation](https://gist.github.com/Serennity007/f9db445d4b6b2d913a5b7a64b8fe68bc) and [current rules](docs/first-run.md).
- **Tool health** separates failed calls from calls with no matched result. Success rates use known outcomes. If none are known, JSON returns `null`. Average duration uses timed calls only, in seconds.
- **Privacy** depends on the output you share. HTML contains agent labels, counts and cost estimates. JSON and terminal reports can identify sessions and tools. Verbose output can include conversation excerpts. Review reports before sharing.

## Test and contribute

```sh
npm test
node --test test/report.test.cjs
```

The first command runs the full suite. The second isolates the [offline export checks](test/report.test.cjs), including filtering, cost totals, empty inputs, output privacy and overwrite protection. In CI, run these checks against the bundled fixtures after installing dependencies. An empty runner home gives no evidence about your own usage.

[CI workflow](.github/workflows/ci.yml) · [Contributing](CONTRIBUTING.md) · [Report a security issue](SECURITY.md)

**More experiments** · [Follow Serennity007](https://github.com/Serennity007) for agent experiments and tool updates. Try [MurmurBay](https://serennity007.github.io/murmurbay/) to replay a rumor with the same random seed.
