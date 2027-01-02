#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { approverDir, approverFingerprint, checkApproverDir } from '../core/approver.js';
import { parseApproveFrom } from '../core/approver-session.js';
import { pendingApprovals } from '../core/approvals.js';
import { channelEnabled, channelRequest } from '../core/channel.js';
import { CONFIG_APPROVER, autoManagedIssues, autoRunning, continueEpicAutoAfterBuild, describeAuto, needsShippingApproval, previewEpic, readAutoState, readAutoStates, releaseChild, runAuto, setEpicWatch, startEpic, unapprovedEpicChildren } from '../core/auto.js';
import { beadsVersionWarning, readBeadsVersion } from '../core/beads.js';
import { BOARD, OPEN_PHASES, PHASES, checkPlan, decideApproval, moveIssue, parseReport, parseVerdict } from '../core/board.js';
import { CONFIG_PATH, readFactoryConfig, withConfigNote } from '../core/config.js';
import { describeRunSlots, machineRunSlots } from '../core/slots.js';
import { describeActivity, formatCost } from '../core/activity.js';
import { boardAttention, collectBoard, runDaemon } from '../core/daemon.js';
import { tryGit } from '../core/git.js';
import { applyStaged, forgetEntry, proposeHarness, readLibraryIndex, recordProbe, recordReuse, stageCompose, stageLesson } from '../core/harness.js';
import { intakeIssue, parseFactoryIntake } from '../core/intake.js';
import { runHealth } from '../core/monitor.js';
import { DEFAULT_OVER9_HOURS, planOver9, runOver9 } from '../core/over9.js';
import { runPhase } from '../core/runner.js';
import { auditLogs } from '../core/state.js';
import { formatStats, parseSince, readStats } from '../core/stats.js';
import { runFix, runRepro } from '../core/stations.js';
import { errorMessage } from '../core/types.js';
import { createApiServer, resolveTokenFile } from '../core/web.js';
import { runGit, worktreeRoot } from '../core/worktree.js';
const HELP = `factory: run the Factory board on local Beads issues, with or without OpenCode.

Board: ${OPEN_PHASES.map((phase) => `${phase} (${Object.keys(BOARD[phase].outcomes).join(', ')})`).join('; ')}; then done or canceled.

  factory init                               write a ${CONFIG_PATH} template (commit it yourself)
  factory intake <issue>                     claim a ready Beads issue, write its packet, put it in triage
  factory run <issue>                        run the issue's current phase once with the configured runner
  factory status                             show the board, pending approvals, and recent runs
  factory stats [--since 7d] [--by phase|day] [--json]
                                             run counts, durations, outcomes, attempts, cost, rework, and lead time
  factory audit                              verify the hash chain of events.jsonl and runs.jsonl; exit 1 on a break
  factory approvals                          list approvals waiting for a person
  factory approve <approval> [--note text]   approve a pending move (interactive terminal only)
  factory release <issue>                    release a single issue a guard held before it ships (interactive terminal only)
  factory reject <approval> [--note text]    reject a pending move (interactive terminal only)
  factory daemon [--interval 30] [--once]    keep running working phases, within the configured limits

Every phase run (auto, daemon, run) takes one of this machine's run slots: maxRuns in factory.json (default 2;
FACTORY_MAX_RUNS overrides it on one machine).
  factory serve [--port 4477] [--host addr] [--token-file path] [--approvals [--approve-from addr]...]
                                             local JSON and SSE API under /api/v1 for the Factory Console (the
                                             board); without --port it takes the next free port. --host 0.0.0.0
                                             also answers on this machine's addresses (WSL NAT, or a VPN that
                                             breaks localhost). --token-file keeps the token in that file
                                             (mode 0600) so the Console can reuse it

Epic automation (a Beads epic whose children and dependencies are the plan):
  factory auto-plan <epic>                   show the waves, claims, and anything that blocks a start
  factory auto <epic> [--release <issue>] [--interval 15] [--no-watch]
                                             one epic command: approve the plan once (interactive terminal), build
                                             children in parallel worktrees, merge into factory/<epic>, ship when
                                             "ship" is in factory.json, and rerun to resume any phase. --release clears
                                             a held child after you confirm; Factory resumes the epic. With
                                             "autoApprove": true, no person is asked for the plan or approval holds.
  factory auto-status [epic]                 show each automated epic and what waits for you
  factory auto-watch <epic> <minutes>        daemon observes an existing PR for 1–1440 minutes
  factory auto-stop <epic>                   stop daemon observation and request a build stop
  factory auto-unstop <epic>                 clear operator stop without starting work

Overnight (needs "autoApprove": true in the committed factory.json):
  factory over9 [epic...] [--hours ${DEFAULT_OVER9_HOURS}] [--dry-run]
                                             build the planned epics one after another with no person. Without names
                                             it takes every open epic by priority. A held or blocked epic does not
                                             stop the rest. No new work starts after --hours. Ends with a report.
                                             --dry-run shows the queue and anything that blocks it

Commands agents run to end a phase:
  factory report <issue> <phase> <outcome> --reason <text> [--summary-file <path>] [--artifact <path>]
                 [--severity <low|medium|high|critical>] [--effort <low|medium|high>] [--impact <low|medium|high>]
  factory submit-plan <issue> <.factory/plans/issue.md> --reason <text>
  factory verdict <issue> <approve|request-changes> --reason <text> [--blocking <text>]... [--follow-up <text>]...
  factory repro <issue> <test-path> [--expect <text>]
  factory fix <issue>

Harness library and contrastive edits (a person approves compose and retain):
  factory library <domain>
  factory library-forget <domain> <entry> --reason <text>   (a person only)
  factory library-reuse <domain> <task> <entry> --note <text> [--outcome helped|hurt|no-effect]
  factory harness-propose <id> <domain> <invariant|domain> <1|2> --diagnosis <text> --file <component> --body-file <path>
  factory harness-probe <id> <invariant|domain> <1|2> --ran <command> --expect <text> --observed <text> [--no-outcome]
  factory harness-compose <id> --keep <base|invariant:1,domain:1> [--cue <text> --lesson <text> --evidence <text> --confidence <high|medium|low> --edit <component|verdict|change|observed> ...]
  factory lesson <id> <domain> --cue <text> --lesson <text> --evidence <text> --expect <text> --observed <text> [--confidence <level>] [--file <component> --body-file <path>] [--edit <row>]
  factory harness-approve <id>

Options: --dir <path> works in another checkout.`;
const options = {
    dir: { type: 'string' },
    reason: { type: 'string' },
    'summary-file': { type: 'string' },
    artifact: { type: 'string' },
    severity: { type: 'string' },
    effort: { type: 'string' },
    impact: { type: 'string' },
    note: { type: 'string' },
    blocking: { type: 'string', multiple: true },
    'follow-up': { type: 'string', multiple: true },
    expect: { type: 'string' },
    observed: { type: 'string' },
    diagnosis: { type: 'string' },
    cue: { type: 'string' },
    lesson: { type: 'string' },
    evidence: { type: 'string' },
    keep: { type: 'string', multiple: true },
    confidence: { type: 'string' },
    edit: { type: 'string', multiple: true },
    outcome: { type: 'string' },
    'no-outcome': { type: 'boolean' },
    'no-watch': { type: 'boolean' },
    release: { type: 'string' },
    file: { type: 'string', multiple: true },
    'body-file': { type: 'string', multiple: true },
    ran: { type: 'string' },
    interval: { type: 'string' },
    once: { type: 'boolean' },
    hours: { type: 'string' },
    'dry-run': { type: 'boolean' },
    port: { type: 'string' },
    host: { type: 'string' },
    'token-file': { type: 'string' },
    approvals: { type: 'boolean' },
    'approve-from': { type: 'string', multiple: true },
    since: { type: 'string' },
    by: { type: 'string' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
};
function isWsl(env) {
    if (env.WSL_DISTRO_NAME || env.WSL_INTEROP)
        return true;
    try {
        return /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
    }
    catch {
        return false;
    }
}
function checkout(dir) {
    const output = tryGit(resolve(dir ?? '.'), ['rev-parse', '--show-toplevel'], { timeout: 10000 });
    if (output === undefined)
        throw new Error('Run factory inside a Git checkout, or pass --dir.');
    return output.trim();
}
// Who is acting. A run started by the harness carries FACTORY_RUN; its agent may act only on its own issue.
function actor(env) {
    return { session: env.FACTORY_RUN ?? 'cli', agent: env.FACTORY_ROLE ?? (env.FACTORY_RUN ? 'factory' : 'person') };
}
// Fails closed: a run that does not name its issue may act on none.
function guardIssue(issue, env) {
    if (env.FACTORY_RUN && !env.FACTORY_ISSUE)
        throw new Error('This run names no issue (FACTORY_ISSUE), so it cannot act on any.');
    if (env.FACTORY_ISSUE && env.FACTORY_ISSUE !== issue)
        throw new Error(`This run works on ${env.FACTORY_ISSUE}; it cannot act on ${issue}.`);
}
const interactive = (env) => !env.FACTORY_RUN && Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY);
async function ask(question) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return (await rl.question(question)).trim();
    }
    finally {
        rl.close();
    }
}
// A person at a terminal answers approval prompts directly; anyone else leaves the approval pending.
function approver(env) {
    if (!interactive(env))
        return undefined;
    return async (report) => {
        const answer = await ask(`Approve ${report.issue}: ${report.phase} → ${report.to} (${report.outcome}: ${report.label})? [y/N] `);
        if (!/^y(es)?$/i.test(answer))
            throw new Error('Not approved; nothing changed.');
        return 'approved';
    };
}
function readBodies(files, bodies) {
    const paths = files ?? [];
    const sources = bodies ?? [];
    if (paths.length === 0 || paths.length !== sources.length)
        throw new Error('Pass one --file and one --body-file for each component.');
    return paths.map((path, index) => {
        const source = sources[index];
        if (!source || !existsSync(source))
            throw new Error(`Body file not found: ${source ?? '(missing)'}`);
        return { path, body: readFileSync(source, 'utf8') };
    });
}
/** `--edit component|verdict|change|observed`, one per changed component. Text after the third bar stays in observed. */
function parseEditRows(rows) {
    if (!rows?.length)
        return undefined;
    return rows.map((row) => {
        const [component, verdict, change, ...rest] = row.split('|');
        if (!component || !verdict || !change || rest.length === 0)
            throw new Error('Each --edit is component|verdict|change|observed.');
        return { component: component.trim(), verdict: verdict.trim(), change: change.trim(), observed: rest.join('|').trim() };
    });
}
function readSummary(path) {
    if (!path)
        return undefined;
    if (!existsSync(path))
        throw new Error(`Summary file not found: ${path}`);
    return readFileSync(path, 'utf8').slice(0, 8000);
}
function need(args, count, usage) {
    const values = args.slice(0, count);
    if (values.length < count || values.some((value) => !value))
        throw new Error(`Usage: ${usage}`);
    return values;
}
async function epicAutoRelease(directory, epic, issue, env) {
    if (!interactive(env))
        throw new Error('factory auto --release needs a person at an interactive terminal.');
    const hold = readAutoState(directory, epic)?.children[issue]?.hold;
    const answer = await ask(`Release ${issue}${hold ? ` (waits: ${hold})` : ''}? Type the issue ID to confirm: `);
    if (answer !== issue)
        throw new Error('Not confirmed; nothing changed.');
    return releaseChild(directory, epic, issue, { by: 'person (terminal)', env });
}
const minutes = (seconds) => (seconds < 90 ? `${seconds}s` : `${Math.round(seconds / 60)}m`);
function printRunning(runs) {
    if (!runs.length)
        return [];
    const lines = ['Running now:'];
    for (const run of runs) {
        const state = run.stuck ? `STUCK: ${run.stuck}` : run.activity?.state === 'retrying' ? 'retrying' : 'running';
        lines.push(`  ${run.issue} ${run.phase}  ${minutes(run.elapsedSeconds)}  ${state}  (last output ${minutes(run.idleSeconds)} ago)`);
        if (run.activity)
            lines.push(`    ${describeActivity(run.activity)}`);
    }
    lines.push('');
    return lines;
}
export function printBoard(board, running, config, managed) {
    const lines = [...printRunning(running)];
    const active = new Set(running.map((run) => run.issue));
    const attention = [];
    const waiting = [];
    for (const item of boardAttention(board, active, config, managed)) {
        const run = item.evidence;
        const tampered = item.reason === 'tampered';
        const detail = item.cause === 'integrity' ? 'Ignored outcome' : item.cause === 'timeout' ? 'Timed out'
            : item.cause === 'interrupted' ? 'Interrupted' : item.cause === 'transient' ? 'Transient primary failure' : 'Unknown primary failure';
        const reason = item.reason === 'backoff' ? `${item.cause === 'interrupted' ? 'Primary run was interrupted' : detail}; waiting until ${item.retryAt}`
            : tampered ? 'Factory detected tampering; inspect the changes before proceeding'
                : `Retry limit reached (${item.attempts}/${item.maxAttempts} counted failures)`;
        const section = item.action === 'wait' ? waiting : attention;
        section.push(`  ${item.issue} ${item.phase}: ${reason}.`);
        if (run) {
            const context = item.action === 'wait' ? '' : `${detail} (${run.phase}). `;
            section.push(`    ${context}Log: ${run.log}${run.session ? `  OpenCode session: ${run.session}` : ''}`);
        }
        else if (item.reason === 'retry-limit')
            section.push(`    ${detail}.`);
        if (item.action === 'inspect-epic')
            attention.push('    Check the epic hold with factory auto-status.');
        else if (item.action === 'retry')
            attention.push(`    After resolving the cause, retry with: factory run ${item.issue}`);
    }
    if (attention.length)
        lines.push('Needs attention:', ...attention, '');
    if (waiting.length)
        lines.push('Waiting to retry:', ...waiting, '');
    if (board.approvals.length) {
        lines.push('Waiting for approval:');
        for (const { id, report } of board.approvals)
            lines.push(`  ${id}  ${report.issue} ${report.phase} → ${report.to} (${report.outcome}): ${report.reason}`);
        lines.push('');
    }
    for (const phase of PHASES) {
        const cards = board.columns[phase];
        lines.push(`${BOARD[phase].name} (${cards.length})`);
        for (const card of cards) {
            const failures = card.lastRun?.result === 'tampered' ? '  [tampering detected]' : card.attempts ? `  [${card.attempts} failed run(s)]` : '';
            lines.push(`  ${card.id}  ${card.title}${failures}${card.approvals.length ? '  [awaiting approval]' : ''}`);
        }
    }
    for (const problem of board.problems)
        lines.push(`! ${problem.id}: ${problem.error}`);
    if (board.runs.length) {
        lines.push('', 'Recent runs:');
        for (const run of board.runs.slice(0, 8))
            lines.push(`  ${run.startedAt}  ${run.issue} ${run.phase}: ${run.result}${run.outcome ? ` (${run.outcome})` : ''}${run.result === 'no-outcome' && run.error ? ` [${run.error.slice(0, 120)}]` : ''}${run.usage?.cost !== undefined ? `  ${formatCost(run.usage.cost)}` : ''}`);
    }
    return lines.join('\n');
}
const TEMPLATE = {
    test: ['npm', 'test', '--', '{test}'],
    timeoutSeconds: 600,
    env: [],
    runner: 'opencode',
    concurrency: 1,
    maxAttempts: 2,
    phaseTimeoutSeconds: 3600,
    integrate: ['npm', 'test'],
    autoConcurrency: 3,
    maxRuns: 2,
    maxMergeAttempts: 2,
};
const RATING_FLAGS = ['severity', 'effort', 'impact'];
export async function main(argv = process.argv.slice(2), env = process.env) {
    const { values, positionals } = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
    const [command, ...args] = positionals;
    if (!command || values.help || command === 'help')
        return HELP;
    const directory = checkout(values.dir);
    const who = actor(env);
    switch (command) {
        case 'init': {
            const path = join(directory, CONFIG_PATH);
            if (existsSync(path))
                throw new Error(`${CONFIG_PATH} already exists.`);
            writeFileSync(path, `${JSON.stringify(TEMPLATE, null, 2)}\n`);
            const warning = beadsVersionWarning(readBeadsVersion(directory));
            return `Wrote ${CONFIG_PATH}. Set the test command and runner, then commit it: Factory reads only the committed copy.${warning ? `\nWarning: ${warning}` : ''}`;
        }
        case 'intake': {
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot start intake.');
            const [issue] = need(args, 1, 'factory intake <issue>');
            const { key } = parseFactoryIntake(issue);
            const session = `ses_cli_${Date.now().toString(36)}`;
            return (await intakeIssue(directory, { key, session })).message;
        }
        case 'run': {
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot start another run.');
            const [issue] = need(args, 1, 'factory run <issue>');
            // A single issue that shipped has no phase left to run: read its pull request instead.
            let config;
            try {
                config = readFactoryConfig(directory, { requireTest: false });
            }
            catch {
                // runPhase reports a missing or bad config itself.
            }
            if (config?.ship) {
                const { watchSingles } = await import('../core/single.js');
                const watched = await watchSingles(directory, { config, log: (line) => console.log(line) }, issue);
                if (watched.length)
                    return watched.map((item) => `${item.issue}: ${item.text}`).join('\n');
            }
            const run = await runPhase(directory, issue);
            const usage = run.usage ? ` ${run.usage.steps} steps, ${run.usage.tools} tool calls${run.usage.cost !== undefined ? `, ${formatCost(run.usage.cost)}` : ''}.` : '';
            return `${run.issue} ${run.phase}: ${run.result}${run.outcome ? ` (${run.outcome} → ${run.to})` : ''}${run.error ? ` (${run.error})` : ''}.${usage} Log: ${run.log}${run.session ? `\nOpenCode session: ${run.session} (opencode --session ${run.session})` : ''}`;
        }
        case 'release': {
            // A guard held a single issue that ships: a person who inspected the worktree releases it, and it ships.
            if (!interactive(env))
                throw new Error('factory release needs a person at an interactive terminal.');
            const [issue] = need(args, 1, 'factory release <issue>');
            const { releaseSingle } = await import('../core/single.js');
            const { readSingleState } = await import('../core/single-state.js');
            const checkHold = readSingleState(directory, issue)?.holdKind === 'verify';
            const released = releaseSingle(directory, issue, 'person (terminal)');
            // The check before review held it: nothing was reviewed, so there is no verdict to record.
            if (checkHold)
                return released;
            const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'A person released the guard hold after inspecting the change.' });
            return `${released} ${await moveIssue(directory, report, { actor: { ...who, approvedBy: 'person (terminal)' }, extra })}`;
        }
        case 'report': {
            const [issue, phase, outcome] = need(args, 3, 'factory report <issue> <phase> <outcome> --reason <text>');
            guardIssue(issue, env);
            const ratings = Object.fromEntries(RATING_FLAGS.filter((name) => values[name]).map((name) => [name, values[name]]));
            const input = { issue, phase, outcome, reason: values.reason, summary: readSummary(values['summary-file']), artifact: values.artifact, ratings: Object.keys(ratings).length ? ratings : undefined };
            if (channelEnabled(env))
                return channelRequest('report', input, env);
            const report = parseReport(input, who.agent);
            return moveIssue(directory, report, { approve: approver(env), actor: who });
        }
        case 'submit-plan': {
            const [issue, plan] = need(args, 2, 'factory submit-plan <issue> <plan> --reason <text>');
            guardIssue(issue, env);
            if (channelEnabled(env))
                return channelRequest('submit-plan', { issue, plan, reason: values.reason }, env);
            const report = parseReport({ issue, phase: 'planning', outcome: 'advance', reason: values.reason, artifact: plan }, who.agent, 'submit_plan');
            checkPlan(directory, plan);
            return moveIssue(directory, report, { approve: approver(env), actor: who });
        }
        case 'verdict': {
            const [issue, verdict] = need(args, 2, 'factory verdict <issue> <approve|request-changes> --reason <text>');
            guardIssue(issue, env);
            const input = { issue, verdict, reason: values.reason, blocking: values.blocking, followUps: values['follow-up'], summary: readSummary(values['summary-file']) };
            if (channelEnabled(env))
                return channelRequest('verdict', input, env);
            const { report, extra } = parseVerdict(input);
            return moveIssue(directory, report, { approve: approver(env), actor: who, extra });
        }
        case 'repro': {
            const [issue, test] = need(args, 2, 'factory repro <issue> <test-path> [--expect <text>]');
            guardIssue(issue, env);
            // Through the channel the test runs in the parent, in this run's checkout, so the receipt is Factory's own.
            if (channelEnabled(env))
                return channelRequest('repro', { issue, test, expect: values.expect }, env);
            return runRepro(directory, { session: who.session, input: { issue, test, expect: values.expect } });
        }
        case 'fix': {
            const [issue] = need(args, 1, 'factory fix <issue>');
            guardIssue(issue, env);
            if (channelEnabled(env))
                return channelRequest('fix', { issue }, env);
            return runFix(directory, { session: who.session, input: { issue } });
        }
        case 'library': {
            const [domain] = need(args, 1, 'factory library <domain>');
            return readLibraryIndex(directory, domain, { includeSuspended: true });
        }
        case 'library-forget': {
            const [domain, entry] = need(args, 2, 'factory library-forget <domain> <entry> --reason <text>');
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot retire library entries.');
            return forgetEntry(directory, { domain, entry, reason: values.reason }, who.agent);
        }
        case 'library-reuse': {
            const [domain, task, entry] = need(args, 3, 'factory library-reuse <domain> <task> <entry> --note <text>');
            return recordReuse(directory, { domain, task, entry, note: values.note, outcome: values.outcome });
        }
        case 'harness-propose': {
            const [id, domain, scope, index] = need(args, 4, 'factory harness-propose <id> <domain> <scope> <index> --diagnosis <text> --file <component> --body-file <path>');
            return proposeHarness(directory, { id, domain, scope, index, diagnosis: values.diagnosis, files: readBodies(values.file, values['body-file']) });
        }
        case 'harness-probe': {
            const [id, scope, index] = need(args, 3, 'factory harness-probe <id> <scope> <index> --ran <command> --expect <text> --observed <text>');
            return recordProbe(directory, { id, scope, index, command: values.ran, expected: values.expect, observed: values.observed, delivered: !values['no-outcome'] });
        }
        case 'harness-compose': {
            const [id] = need(args, 1, 'factory harness-compose <id> --keep <base|slots>');
            const staged = stageCompose(directory, {
                id,
                keep: (values.keep ?? []).join(','),
                cue: values.cue,
                lesson: values.lesson,
                evidence: values.evidence,
                confidence: values.confidence,
                edits: parseEditRows(values.edit),
            });
            if (!interactive(env))
                return `Pending compose ${staged.id}. Run factory harness-approve ${staged.id} at a terminal.`;
            const answer = await ask(`Approve harness compose ${staged.id} (${staged.decision})? [y/N] `);
            if (!/^y(es)?$/i.test(answer))
                throw new Error('Not approved; the compose stays pending.');
            return applyStaged(directory, staged.id);
        }
        case 'lesson': {
            const [id, domain] = need(args, 2, 'factory lesson <id> <domain> --cue <text> --lesson <text> --evidence <text> --expect <text> --observed <text>');
            const staged = stageLesson(directory, {
                id,
                domain,
                cue: values.cue,
                lesson: values.lesson,
                evidence: values.evidence,
                expected: values.expect,
                observed: values.observed,
                confidence: values.confidence,
                files: values.file?.length ? readBodies(values.file, values['body-file']) : undefined,
                edits: parseEditRows(values.edit),
            });
            if (!interactive(env))
                return `Pending lesson ${staged.id}. Run factory harness-approve ${staged.id} at a terminal.`;
            const answer = await ask(`Approve harness lesson ${staged.id}? [y/N] `);
            if (!/^y(es)?$/i.test(answer))
                throw new Error('Not approved; the lesson stays pending.');
            return applyStaged(directory, staged.id);
        }
        case 'harness-approve': {
            if (!interactive(env))
                throw new Error('factory harness-approve needs a person at an interactive terminal.');
            const [id] = need(args, 1, 'factory harness-approve <id>');
            const answer = await ask(`Approve pending harness ${id}? Type the id to confirm: `);
            if (answer !== id)
                throw new Error('Not confirmed; nothing changed.');
            return applyStaged(directory, id);
        }
        case 'auto-watch':
        case 'auto-stop':
        case 'auto-unstop': {
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot control automation.');
            const [epic, minutes] = command === 'auto-watch' ? need(args, 2, 'factory auto-watch <epic> <minutes>') : need(args, 1, `factory ${command} <epic>`);
            if (command === 'auto-watch' && !(Number(minutes) > 0))
                throw new Error('Expected positive watch minutes.');
            return setEpicWatch(directory, epic, command === 'auto-watch' ? Number(minutes) : command === 'auto-stop' ? 0 : -1);
        }
        case 'auto-plan': {
            const [epic] = need(args, 1, 'factory auto-plan <epic>');
            return (await previewEpic(directory, epic)).text;
        }
        case 'auto': {
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot start epic automation.');
            const [epic] = need(args, 1, 'factory auto <epic>');
            if (values.release)
                return epicAutoRelease(directory, epic, values.release, env);
            const controller = new AbortController();
            process.once('SIGINT', () => controller.abort());
            process.once('SIGTERM', () => controller.abort());
            const shipOpts = {
                intervalSeconds: Number(values.interval ?? 15),
                signal: controller.signal,
                watch: !values['no-watch'],
                log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
            };
            const existing = readAutoState(directory, epic);
            const reapprove = existing?.status === 'finished' && needsShippingApproval(existing, readFactoryConfig(directory, { requireTest: false }));
            if (!reapprove) {
                const afterBuild = await continueEpicAutoAfterBuild(directory, epic, shipOpts);
                if (afterBuild !== undefined)
                    return afterBuild;
            }
            const preview = await previewEpic(directory, epic);
            if (preview.problems.length)
                throw new Error(preview.text);
            const unapproved = unapprovedEpicChildren(preview, existing);
            if ((!existing || unapproved.length) && preview.autoApprove) {
                // Full auto: the committed config approves the plan, so no person is asked.
                console.log(preview.text);
                await startEpic(directory, epic, { approvedBy: CONFIG_APPROVER });
            }
            else if (!existing || unapproved.length || reapprove) {
                // Approving the plan is a person's decision, made once per epic (and again for children added later).
                if (!interactive(env)) {
                    throw new Error(`${epic} needs a person to approve its plan${existing ? ` (${unapproved.map((child) => child.id).join(', ')} not yet approved)` : ''}. Run factory auto ${epic} at an interactive terminal.`);
                }
                console.log(preview.text);
                const answer = await ask(`\nApprove this plan? Type the epic ID to confirm: `);
                if (answer !== epic)
                    throw new Error('Not approved; nothing changed.');
                await startEpic(directory, epic, { approvedBy: 'person (terminal)', approvedPreview: preview });
                if (reapprove) {
                    const shipped = await continueEpicAutoAfterBuild(directory, epic, shipOpts);
                    if (shipped !== undefined)
                        return shipped;
                }
            }
            const summary = await runAuto(directory, epic, shipOpts);
            return summary.text;
        }
        case 'over9': {
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot start over9.');
            const epics = args.length ? { epics: args } : {};
            if (values['dry-run'])
                return (await planOver9(directory, epics)).text;
            const controller = new AbortController();
            process.once('SIGINT', () => controller.abort());
            process.once('SIGTERM', () => controller.abort());
            const { report, text } = await runOver9(directory, {
                ...epics,
                ...(values.hours === undefined ? {} : { hours: Number(values.hours) }),
                intervalSeconds: Number(values.interval ?? 15),
                signal: controller.signal,
                log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
            });
            return `${text}\nReport: ${report}`;
        }
        case 'auto-status': {
            const [epic] = args;
            const states = epic ? [readAutoState(directory, epic)].filter((state) => state !== undefined) : readAutoStates(directory);
            if (!states.length)
                return epic ? `${epic} is not automated.` : 'No automated epics.';
            return withConfigNote(directory, `${states.map((state) => `${describeAuto(state)}${autoRunning(directory, state.epic) ? '\n(running now)' : ''}`).join('\n\n')}\n\n${describeRunSlots(machineRunSlots(readFactoryConfig(directory, { requireTest: false }), env))}`);
        }
        case 'auto-ship':
        case 'auto-release':
            throw new Error(`factory ${command} was removed. Run factory auto <epic> to build, ship, or resume; factory auto <epic> --release <issue> releases a held child.`);
        case 'status': {
            const config = readFactoryConfig(directory, { requireTest: false });
            const board = printBoard(await collectBoard(directory, { runScope: 'phase' }), runHealth(directory, { config }), config, autoManagedIssues(directory));
            return withConfigNote(directory, `${board}\n${describeRunSlots(machineRunSlots(config, env))}`);
        }
        case 'stats': {
            const by = values.by ?? 'phase';
            if (by !== 'phase' && by !== 'day')
                throw new Error('--by must be phase or day.');
            const stats = readStats(directory, { since: parseSince(values.since), by });
            return values.json ? JSON.stringify(stats, null, 2) : formatStats(stats);
        }
        case 'audit': {
            const { events, runs } = auditLogs(directory);
            const describe = (name, result) => `${name}: ${result.status}${result.line ? ` (first bad line ${result.line})` : ''}`;
            if (events.status === 'broken' || runs.status === 'broken')
                process.exitCode = 1;
            return `${describe('events.jsonl', events)}\n${describe('runs.jsonl', runs)}`;
        }
        case 'approvals': {
            const list = pendingApprovals(directory);
            return list.length
                ? list.map(({ id, report }) => `${id}  ${report.issue} ${report.phase} → ${report.to} (${report.outcome}): ${report.reason}`).join('\n')
                : 'No approvals waiting.';
        }
        case 'approve':
        case 'reject': {
            // Approval is a person's decision: refuse inside a phase run and without a terminal to confirm at.
            if (!interactive(env))
                throw new Error(`factory ${command} needs a person at an interactive terminal.`);
            const [id] = need(args, 1, `factory ${command} <approval>`);
            const item = pendingApprovals(directory).find((entry) => entry.id === id);
            if (!item)
                throw new Error(`No pending approval ${id}.`);
            const { report } = item;
            const answer = await ask(`${command === 'approve' ? 'Approve' : 'Reject'} ${report.issue}: ${report.phase} → ${report.to} (${report.outcome})? Type the issue ID to confirm: `);
            if (answer !== report.issue)
                throw new Error('Not confirmed; nothing changed.');
            return decideApproval(directory, id, command, { by: 'person (terminal)', note: values.note, channel: 'terminal', credential: 'tty' });
        }
        case 'daemon': {
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot start the daemon.');
            const controller = new AbortController();
            process.once('SIGINT', () => controller.abort());
            process.once('SIGTERM', () => controller.abort());
            await runDaemon(directory, {
                intervalSeconds: Number(values.interval ?? 30),
                once: values.once,
                signal: controller.signal,
                log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
            });
            return 'Daemon stopped.';
        }
        case 'serve': {
            if (env.FACTORY_RUN)
                throw new Error('A phase run cannot start the API server.');
            if (values['approve-from'] && !values.approvals)
                throw new Error('--approve-from needs --approvals.');
            const approveFrom = parseApproveFrom(values['approve-from'] ?? []);
            const port = values.port === undefined ? 4477 : Number(values.port);
            if (!Number.isInteger(port) || port < 0 || port > 65535)
                throw new Error('--port must be a port number from 0 to 65535.');
            const tokenFile = values['token-file'] ? resolveTokenFile(resolve(values['token-file'])) : undefined;
            // Console approvals (docs/CONSOLE-APPROVALS.md): only at a terminal a person watches, with a safe approver directory.
            const approver = approverDir(env);
            const toplevel = runGit(directory, ['rev-parse', '--show-toplevel']).stdout.trim() || directory;
            let approvalsOff = values.approvals ? undefined : 'Approvals are off. Start factory serve --approvals at an interactive terminal.';
            if (values.approvals && !interactive(env))
                approvalsOff = 'Approvals are off: factory serve has no interactive terminal (stdin and stdout must be a TTY), so a code could not be shown only to the person.';
            if (values.approvals && !approvalsOff)
                approvalsOff = checkApproverDir(approver, { repoToplevel: toplevel, worktreeRoot: worktreeRoot(toplevel) });
            const approverPin = !approvalsOff && values.approvals ? approverFingerprint(approver) : undefined;
            const approvals = approvalsOff
                ? { enabled: false, reason: approvalsOff }
                : {
                    enabled: true,
                    approveFrom,
                    // The terminal is the only place the code goes. It is never logged or sent to the API.
                    onCode: (code, expiresAt) => process.stdout.write(`\nApprovals unlock code: ${code.slice(0, 4)}-${code.slice(4)}  (type it into the Console; valid until ${expiresAt.toLocaleTimeString()}, one use)\n`),
                    check: () => {
                        const problem = checkApproverDir(approver, { repoToplevel: toplevel, worktreeRoot: worktreeRoot(toplevel) });
                        if (problem)
                            return `Approvals are off: approver directory: ${problem}`;
                        return approverPin !== undefined && approverFingerprint(approver) !== approverPin ? 'Approvals are off: the approver directory changed while serving. Restart factory serve.' : undefined;
                    },
                };
            const web = createApiServer(directory, { port, portAttempts: values.port === undefined ? 20 : 1, approvals, ...(values.host ? { host: values.host } : {}), ...(tokenFile ? { token: tokenFile.token } : {}) });
            await web.listen();
            const [first, ...others] = web.urls;
            const lines = [
                `Factory API: ${first}/api/v1`,
                ...others.map((url) => `          or: ${url}/api/v1`),
                'Factory Console (the board): http://localhost:4202; start it with `npm run console` in the opencode-factory clone.',
            ];
            if (values.host)
                lines.push(`It also answers on ${values.host}: anyone who can reach this machine and has the token can read the API. Keep it on a trusted network.`);
            else if (isWsl(env))
                lines.push('WSL: if localhost does not reach WSL (NAT networking with localhost forwarding off, or a VPN), restart with --host 0.0.0.0 and point the Console at the address that shows this WSL IP.');
            if (tokenFile)
                lines.push(`Token file: ${resolve(values['token-file'] ?? '')} (${tokenFile.created ? 'created' : 'reused'}). The Console reads this file; send the token as Authorization: Bearer to the API.`);
            else
                lines.push(`Token: ${web.token} (send as Authorization: Bearer; pass --token-file so the Console can read it).`);
            lines.push('The token is the only key to the API; do not share it. Ctrl-C stops the server.');
            if (values.approvals)
                lines.push(approvalsOff ? `${approvalsOff} The API is read-only; decide with factory approve at a terminal.` : `Approvals are on: the Console can approve or reject after you type the unlock code printed below. ${approveFrom.length ? `Also allowed from ${approveFrom.join(', ')} (the session cookie travels in clear over plain HTTP).` : 'Local clients only.'}`);
            console.log(lines.join('\n'));
            // A first code now, then a fresh one when it expires, is burned, or a session ends.
            const ticker = web.approver ? setInterval(() => web.approver?.tick(), 5000) : undefined;
            ticker?.unref();
            web.approver?.tick();
            await new Promise((done) => {
                process.once('SIGINT', () => done());
                process.once('SIGTERM', () => done());
            });
            clearInterval(ticker);
            web.server.close();
            return 'Server stopped.';
        }
        default:
            throw new Error(`Unknown command: ${command}\n\n${HELP}`);
    }
}
// Run only when executed directly (npm links the bin through a symlink, so compare real paths).
function isMain() {
    const entry = process.argv[1];
    if (!entry)
        return false;
    try {
        return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
    }
    catch {
        return false;
    }
}
export function runCli() {
    main().then((output) => {
        if (output)
            console.log(output);
    }, (error) => {
        console.error(`factory: ${errorMessage(error)}`);
        process.exitCode = 1;
    });
}
if (isMain())
    runCli();
