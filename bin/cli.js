#!/usr/bin/env node

'use strict';

const path = require('path');
const fs = require('fs');
const { program } = require('commander');
const chalk = require('chalk');
const { OpenCodeParser } = require('../src/parsers/opencode');
const { ClaudeCodeParser } = require('../src/parsers/claude-code');
const { KimiCodeParser } = require('../src/parsers/kimi-code');
const { CodexParser } = require('../src/parsers/codex');
const { SessionAnalyzer } = require('../src/analyzers/session');
const { Reporter } = require('../src/reporters/terminal');

const pkg = require(path.join(__dirname, '..', 'package.json'));

const AGENTS = {
  'opencode': { parser: OpenCodeParser, status: 'supported' },
  'claude-code': { parser: ClaudeCodeParser, status: 'supported' },
  'kimi-code': { parser: KimiCodeParser, status: 'supported' },
  'codex': { parser: CodexParser, status: 'supported' },
  'cursor': { parser: null, status: 'coming soon' },
  'windsurf': { parser: null, status: 'coming soon' },
  'cline': { parser: null, status: 'coming soon' },
  'continue': { parser: null, status: 'coming soon' },
};

program
  .name('agent-trace')
  .description('Trace your AI coding agent - costs, tokens, tool health, session timeline')
  .version(pkg.version)
  .argument('[directory]', 'Search only this directory. Omit it to search the default log locations in your home directory.')
  .option('-s, --session <id>', 'Analyze specific session ID')
  .option('-j, --json', 'Output as JSON')
  .option('--html <file>', 'Write an offline aggregate report to a new .html file')
  .option('-v, --verbose', 'Show detailed conversation timeline and active periods')
  .option('-a, --agent <type>', 'Agent type (opencode, claude-code, kimi-code, codex)', 'auto')
  .option('--list-agents', 'List supported agents')
  .option('-n, --top <count>', 'Show top N sessions by cost (positive integer)', '5')
  .option('--all', 'Show all sessions (including empty)')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ${chalk.cyan('agent-trace')}                        # Search default log locations
  $ ${chalk.cyan('agent-trace .')}                      # Search only the current directory
  $ ${chalk.cyan('agent-trace -a claude-code')}         # Analyze Claude Code sessions
  $ ${chalk.cyan('agent-trace -a kimi-code')}           # Analyze Kimi Code sessions
  $ ${chalk.cyan('agent-trace -a opencode')}             # Analyze OpenCode sessions
  $ ${chalk.cyan('agent-trace -a codex')}                # Analyze Codex sessions
  $ ${chalk.cyan('agent-trace --json')}                  # Output as JSON
  $ ${chalk.cyan('agent-trace ./logs --html usage.html')} # Write an offline, aggregate-only report
  $ ${chalk.cyan('agent-trace -v')}                      # Show conversation timeline and active periods
  $ ${chalk.cyan('agent-trace -s session-id')}           # Analyze specific session
  $ ${chalk.cyan('agent-trace -n 10')}                   # Show top 10 sessions

${chalk.bold('Supported Agents:')}
  ${chalk.green('opencode')}      - OpenCode ✅
  ${chalk.green('claude-code')}  - Claude Code ✅
  ${chalk.green('kimi-code')}    - Kimi Code ✅
  ${chalk.green('codex')}        - Codex ✅
  ${chalk.yellow('cursor')}       - Cursor (coming soon)
  ${chalk.yellow('windsurf')}     - Windsurf (coming soon)
  ${chalk.yellow('cline')}        - Cline (coming soon)
  ${chalk.yellow('continue')}     - Continue (coming soon)
`)
  .parse(process.argv);

const opts = program.opts();

// parseInt() silently turned "-n 0" and "-n abc" into 5 and let "-n -1" print a
// nonsensical "Top -1" table, so validate the option explicitly instead.
function parseTopCount(raw) {
  const count = Number(raw);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`Invalid --top value "${raw}": expected a positive integer (e.g. -n 5).`);
  }
  return count;
}

if (opts.html !== undefined) {
  if (opts.json || opts.verbose || opts.listAgents) {
    program.error('--html cannot be combined with --json, --verbose or --list-agents');
  }
  if (!/\.html?$/i.test(opts.html)) program.error('--html requires a .html or .htm filename');
}

function writeReport(sessions) {
  const { renderReport } = require('../src/reporters/html');
  // Validate and render the whole report before creating a file.
  const html = renderReport(sessions);
  try {
    fs.writeFileSync(opts.html, html, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Report file already exists. Choose a new filename.');
    throw error;
  }
  console.log('Wrote aggregate report for ' + sessions.length + ' session(s) to ' + opts.html);
}

if (opts.listAgents) {
  console.log('\nSupported agents:\n');
  for (const [name, info] of Object.entries(AGENTS)) {
    const status = info.status === 'supported' ? chalk.green('✅') : chalk.yellow('🔜');
    console.log(`  ${status} ${name}`);
  }
  console.log('');
  process.exit(0);
}

async function main() {
  const topN = parseTopCount(opts.top);
  if (program.args.length && !fs.statSync(path.resolve(program.args[0])).isDirectory()) {
    throw new Error('Session input must be a directory');
  }
  if (!opts.json && !opts.html) {
    console.log('');
    console.log(chalk.bold.cyan('  🔍 agent-trace — AI Agent Trajectory Analyzer'));
    console.log(chalk.gray('  ─────────────────────────────────────────────────'));
    console.log('');
  }

  // Determine which parsers to use
  let parsers = [];
  if (opts.agent === 'auto') {
    // Try all supported parsers
    for (const [name, info] of Object.entries(AGENTS)) {
      if (info.parser) {
        parsers.push({ name, parser: new info.parser() });
      }
    }
  } else {
    const agentConfig = AGENTS[opts.agent];
    if (!agentConfig) {
      console.error(chalk.red(`  ✗ Unknown agent: ${opts.agent}`));
      console.error(chalk.gray(`  Available: ${Object.keys(AGENTS).join(', ')}`));
      process.exit(1);
    }
    if (!agentConfig.parser) {
      throw new Error(`${opts.agent} support coming soon.`);
    }
    parsers.push({ name: opts.agent, parser: new agentConfig.parser() });
  }

  // Find sessions from all parsers
  let allSessions = [];
  for (const { name, parser } of parsers) {
    // Explicit input must never fall back to personal log discovery.
    if (program.args.length) parser.sessionPaths = [path.resolve(program.args[0])];
    const sessions = parser.findSessions();
    // Diagnostics go to stderr so JSON output stays machine-readable.
    for (const warning of parser.warnings || []) {
      console.error(chalk.yellow(`  ⚠️  ${warning}`));
    }
    for (const session of sessions) {
      allSessions.push({ ...session, agentName: name, parser });
    }
  }

  if (allSessions.length === 0) {
    if (opts.session) throw new Error(`Session not found: ${opts.session}`);
    if (opts.html) return writeReport([]);
    if (opts.json) { console.log('[]'); return; }
    console.log(chalk.yellow('  No sessions found.'));
    console.log(chalk.gray('  Make sure your AI agent has run at least once.'));
    process.exit(0);
  }

  // Filter out empty sessions unless --all is specified
  const totalFound = allSessions.length;
  if (!opts.all) {
    allSessions = allSessions.filter(s => s.hasContent !== false);
  }

  if (allSessions.length === 0) {
    if (opts.session) throw new Error(`Session not found: ${opts.session}`);
    if (opts.html) return writeReport([]);
    if (opts.json) { console.log('[]'); return; }
    console.log(chalk.yellow(`  No sessions with content found (${totalFound} empty sessions filtered).`));
    console.log(chalk.gray('  Use --all to show all sessions.'));
    process.exit(0);
  }

  if (!opts.json && !opts.html) {
    console.log(chalk.green(`  ✓ Found ${allSessions.length} session(s) with content (${totalFound} total)`));
    console.log('');
  }

  // Filter by session ID if specified
  if (opts.session) {
    allSessions = allSessions.filter(s => s.id === opts.session);
    if (allSessions.length === 0) {
      console.error(chalk.red(`  ✗ Session not found: ${opts.session}`));
      process.exit(1);
    }
  }

  // Parse all sessions first
  const parsedSessions = [];
  for (const session of allSessions) {
    try {
      let parsed;
      if (session.data) {
        parsed = session.parser.parseSession(session.data);
      } else {
        parsed = session.parser.parseSession(session);
      }
      parsed.agentName = session.agentName;
      // Keep the parser around so the timeline can be built for every agent.
      parsed.parser = session.parser;
      parsedSessions.push(parsed);
    } catch (err) {
      console.error(chalk.yellow(`  ⚠️  Error parsing session ${session.id}: ${err.message}`));
      process.exitCode = 1;
    }
  }

  if (opts.html) {
    if (process.exitCode) throw new Error('Some sessions failed to parse. Report not written.');
    return writeReport(parsedSessions);
  }

  // Sort by cost descending
  parsedSessions.sort((a, b) => b.cost - a.cost);

  if (opts.json) {
    const reports = parsedSessions.map(parsed => ({
      agent: parsed.agentName,
      session: parsed.id,
      stats: SessionAnalyzer.getStats(parsed),
      costBreakdown: SessionAnalyzer.getCostBreakdown(parsed),
      toolUsage: SessionAnalyzer.getToolUsage(parsed.toolCalls),
      anomalies: SessionAnalyzer.detectAnomalies(parsed),
      timeline: opts.verbose
        ? parsed.parser.getTimeline(parsed.messages) : undefined,
    }));
    console.log(JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2));
    return;
  }

  // Summary view for multiple sessions
  if (parsedSessions.length > 1 && !opts.session) {
    const TERM_WIDTH = 80;
    const DIVIDER = chalk.gray('  ' + '─'.repeat(TERM_WIDTH - 4));

    console.log(chalk.bold.cyan('  📊 Summary'));
    console.log(DIVIDER);

    // Calculate totals
    let totalCost = 0;
    let totalTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let totalMessages = 0;
    let totalToolCalls = 0;
    let totalDuration = 0;

    for (const parsed of parsedSessions) {
      totalCost += parsed.cost;
      totalTokens.input += parsed.totalTokens.input;
      totalTokens.output += parsed.totalTokens.output;
      totalTokens.cacheRead += parsed.totalTokens.cacheRead || 0;
      totalTokens.cacheWrite += parsed.totalTokens.cacheWrite || 0;
      totalMessages += parsed.messages.length;
      totalToolCalls += parsed.toolCalls.length;
      totalDuration += parsed.duration;
    }

    console.log(`  Sessions:      ${chalk.bold(parsedSessions.length)}`);
    console.log(`  Total Cost:    ${chalk.bold.green(`$${totalCost.toFixed(4)}`)}`);
    console.log(`  Total Tokens:  ${chalk.bold(SessionAnalyzer.getTokenTotal(totalTokens).toLocaleString())}`);
    console.log(`  Total Messages: ${chalk.bold(totalMessages)}`);
    console.log(`  Total Tools:   ${chalk.bold(totalToolCalls)}`);
    console.log(`  Total Time:    ${chalk.bold(Reporter.formatDuration(totalDuration))}`);
    console.log('');

    // Top sessions table
    const topSessions = parsedSessions.slice(0, topN);

    console.log(chalk.bold(`  💰 Top ${topN} Most Expensive Sessions`));
    console.log(DIVIDER);
    console.log(chalk.gray('  Rank  Session ID                         Cost      Tokens    Messages'));
    console.log(chalk.gray('  ────  ─────────────────────────────────  ────────  ────────  ────────'));

    for (let i = 0; i < topSessions.length; i++) {
      const p = topSessions[i];
      const rank = String(i + 1).padStart(4);
      const id = p.id.substring(0, 36).padEnd(36);
      const cost = `$${p.cost.toFixed(4)}`.padStart(8);
      const tokens = SessionAnalyzer.getTokenTotal(p.totalTokens).toLocaleString().padStart(8);
      const msgs = String(p.messages.length).padStart(8);
      console.log(`  ${rank}  ${chalk.cyan(id)}  ${chalk.green(cost)}  ${tokens}  ${msgs}`);
    }
    console.log('');

    // Show detailed view for top session
    if (topSessions.length > 0) {
      const top = topSessions[0];
      console.log(chalk.bold(`  🔎 Most Expensive Session Detail`));
      console.log(DIVIDER);
      const stats = SessionAnalyzer.getStats(top);
      const costBreakdown = SessionAnalyzer.getCostBreakdown(top);
      const toolUsage = SessionAnalyzer.getToolUsage(top.toolCalls);
      const anomalies = SessionAnalyzer.detectAnomalies(top);
      const timeline = opts.verbose ? top.parser.getTimeline(top.messages) : [];
      Reporter.display(top, stats, costBreakdown, toolUsage, anomalies, timeline);
    }

    // Cost order is not time order. Never infer recency from a missing timestamp.
    const latestSession = parsedSessions.reduce((latest, session) => {
      if (!Number.isFinite(session.endTime?.getTime())) return latest;
      return !latest || session.endTime > latest.endTime ? session : latest;
    }, null);

    if (latestSession && latestSession !== topSessions[0]) {
      console.log(chalk.bold('  🕐 Latest Session'));
      console.log(DIVIDER);
      console.log('  ' + latestSession.agentName + ' · ' + latestSession.id + ' · ' + latestSession.endTime.toISOString());
      const stats = SessionAnalyzer.getStats(latestSession);
      const costBreakdown = SessionAnalyzer.getCostBreakdown(latestSession);
      const toolUsage = SessionAnalyzer.getToolUsage(latestSession.toolCalls);
      const anomalies = SessionAnalyzer.detectAnomalies(latestSession);
      const timeline = opts.verbose ? latestSession.parser.getTimeline(latestSession.messages) : [];
      Reporter.display(latestSession, stats, costBreakdown, toolUsage, anomalies, timeline);
    }

    console.log(DIVIDER);
    console.log(chalk.dim('  agent-trace | Read-only, local analysis | github.com/Serennity007/agent-trace'));
    console.log('');
  } else {
    // Single session or specific session requested
    for (const parsed of parsedSessions) {
      try {
        console.log(chalk.bold(`  Agent: ${parsed.agentName}`));
        const stats = SessionAnalyzer.getStats(parsed);
        const costBreakdown = SessionAnalyzer.getCostBreakdown(parsed);
        const toolUsage = SessionAnalyzer.getToolUsage(parsed.toolCalls);
        const anomalies = SessionAnalyzer.detectAnomalies(parsed);
        const timeline = opts.verbose ? parsed.parser.getTimeline(parsed.messages) : [];
        Reporter.display(parsed, stats, costBreakdown, toolUsage, anomalies, timeline);
      } catch (err) {
        console.log(chalk.yellow(`  ⚠️  Error displaying session ${parsed.id}: ${err.message}`));
      }
    }
  }
}

main().catch(err => {
  console.error(chalk.red(`\n  Error: ${err.message}\n`));
  process.exit(1);
});
