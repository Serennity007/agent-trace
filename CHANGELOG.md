# Changelog

## Unreleased

- Add a bilingual browser demo based on six synthetic sessions. Show the success count and denominator in each report, excluding unresolved calls.
- Sort Kimi Code messages across agent streams, ignore invalid dates and preserve epoch zero. Resolve tool calls within their original agent stream.
- Clarify that omitting the directory searches the supported home locations. Use an explicit directory to limit discovery.

- Preserve cache write breakdowns across matching Claude Code totals and partial updates.
- Restrict Codex discovery to calendar dates and ignore invalid timestamps when measuring durations.

- Show the latest session only when a valid end time is available. Identify it by agent, session ID and UTC timestamp.
- Compare each category’s share of tokens and estimated cost in the offline report.
- Count the latest valid usage fields per Claude response ID. Ignore malformed token counters and guard sums against unsafe values.
- Match overlapping Claude Code, Codex and Kimi Code results by call ID. Respect explicit OpenCode failures, including zero-duration calls.
- Report unresolved calls separately. JSON tool usage now includes `failed`, `unresolved` and `timed`. The success rate is `null` when there are no known outcomes. Display elapsed seconds correctly in the terminal.
- Add `--html <file>` for an offline English/Chinese usage report with aggregate counts, per-agent estimates, token categories and reported tool failures. Refuse to overwrite files.
- Provide a downloadable offline HTML sample checked against a fresh export in the test suite.
- Include a synthetic four-agent example and end-to-end checks for filtering, totals and data minimization.
- Reconcile Codex per-turn usage with cumulative snapshots, and match out-of-order tool results by call ID.
- Ignore unrelated OpenCode JSON, preserve empty sessions for `--all` and allow filename selection for exports without an ID.

## [1.0.4] - 2026-11-24

- Honor explicit session directories instead of discovering personal log locations.
- Emit one parseable JSON document for zero, one or multiple sessions; diagnostics use stderr. Preserve the single-session report object, using arrays for zero/multiple reports.
- Fail for unsupported agents, invalid directories and absent explicitly selected sessions.
- Add a synthetic first-run fixture and four actual CLI integration checks.
- Align install commands, package/lock metadata and the Node.js 18+ requirement with the scoped package.
- Claude Code parser: a response split across several jsonl entries shared one message id and repeated its usage object, so tokens and estimated cost were counted once per entry. Usage is now counted once per message id (reported by @mattabate in issue #1).
- Claude Code parser: `cache_read_input_tokens` and `cache_creation_input_tokens` are now collected and priced in the cost analysis instead of being ignored.

## [1.0.3] - 2026-08-30

### Fixed
- All GitHub links updated from old username `liangzhengtao` to `Serennity007` (old username no longer exists, no redirect)
- Terminal footer now prints the correct repository URL

## [1.0.2] - 2026-08-19

### Fixed
- Codex parser: token_count events are cumulative, now takes last value instead of summing
- Codex parser: correctly parses event_msg user_message/agent_message and response_item
- Claude Code parser: added hasContent filtering and sort by modification time
- OpenCode parser: added hasContent filtering and sort by modification time

## [1.0.1] - 2026-08-19

### Added
- Summary view for multiple sessions
- Top N most expensive sessions display
- Latest session detail view
- Empty session filtering (use --all to show all)
- Session sorting by cost (descending)

### Improved
- Kimi Code parser: better timestamp extraction and duration calculation
- Conversation timeline: clearer role tags ([YOU], [AI], [TL])
- Tool health display: duration formatting
- CLI: --top option to control number of sessions shown

## [1.0.0] - 2026-08-19

### Added
- Initial release
- Support for OpenCode, Claude Code, Kimi Code, Codex
- Session overview, cost analysis, tool health
- Anomaly detection
- Active period tracking
- Conversation timeline
- JSON output mode
- Terminal report with color coding
