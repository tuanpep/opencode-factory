import { rmSync, writeFileSync } from 'node:fs';
import { pendingApprovals } from './approvals.js';
import { autoManagedIssues, observeEpic, readAutoStates } from './auto.js';
import { boardBeadsShow, readBeadsIssuesAsync } from './beads.js';
import { BOARD, PHASES, currentPhase, isPhase } from './board.js';
import { readFactoryConfig } from './config.js';
import { describeRunSlots, machineRunSlots } from './slots.js';
import { failedAttempts, isWorkingPhase, readRuns, recoverOrphanRuns, retryDelay, runPhase } from './runner.js';
import { DAEMON_FILE, factoryStatePath, readFactoryEvents } from './state.js';
import { errorMessage } from './types.js';
const emptyColumns = () => Object.fromEntries(PHASES.map((phase) => [phase, []]));
// The board as Factory knows it: every issue in its event log, with its current Beads phase.
export async function collectBoard(directory, { show, showMany, events = readFactoryEvents(directory), runs = readRuns(directory) } = {}) {
    const ids = [...new Set(events.map((event) => event.issue).filter((id) => typeof id === 'string'))];
    // One `bd show` for every card: Beads answers one process at a time, so a call per card queues them all.
    const bulk = showMany ?? (show ? undefined : readBeadsIssuesAsync);
    let lookup = (id) => (show ?? boardBeadsShow)(directory, id);
    if (bulk) {
        try {
            const found = await bulk(directory, ids);
            lookup = (id) => {
                const issue = found.get(id);
                if (!issue)
                    throw new Error(`Beads has no issue ${id}.`);
                return issue;
            };
        }
        catch (error) {
            // The whole read failed (most often a busy store): one problem for the board, not the same one per card.
            return { columns: emptyColumns(), approvals: pendingApprovals(directory), problems: [{ id: 'beads', error: errorMessage(error) }], runs: runs.slice(-20).reverse() };
        }
    }
    const approvals = pendingApprovals(directory);
    const columns = emptyColumns();
    const problems = [];
    const cards = await Promise.all(ids.map(async (id) => {
        try {
            const issue = await lookup(id);
            const phase = currentPhase(issue.labels)?.phase;
            if (!isPhase(phase))
                return undefined;
            const issueEvents = events.filter((event) => event.issue === id);
            const issueRuns = runs.filter((run) => run.issue === id);
            return {
                phase,
                card: {
                    id, title: issue.title ?? '', status: issue.status, phase,
                    labels: (issue.labels ?? []).filter((label) => !label.startsWith('factory:')),
                    approvals: approvals.filter((approval) => approval.report.issue === id),
                    attempts: isWorkingPhase(phase) ? failedAttempts(directory, id, phase, { events, runs }) : 0,
                    lastEvent: issueEvents.at(-1),
                    lastRun: issueRuns.at(-1),
                },
            };
        }
        catch (error) {
            problems.push({ id, error: errorMessage(error) });
            return undefined;
        }
    }));
    for (const entry of cards) {
        if (entry)
            columns[entry.phase].push(entry.card);
    }
    return { columns, approvals, problems, runs: runs.slice(-20).reverse() };
}
// Issues a daemon tick may run now: working phase, no pending approval, attempts left, not stalled by a person.
export function runnable(board, { maxAttempts }) {
    return PHASES.filter((phase) => isWorkingPhase(phase))
        .flatMap((phase) => board.columns[phase])
        .filter((card) => card.status !== 'closed' && card.approvals.length === 0 && card.attempts < maxAttempts);
}
// One scheduling pass. Building edits the checkout, so at most one building run at a time; other phases run in
// parallel up to the configured concurrency.
export async function tick(directory, { running = new Map(), overrides = {}, log = () => { } } = {}) {
    const config = overrides.config ?? readFactoryConfig(directory, { requireTest: false });
    for (const run of recoverOrphanRuns(directory))
        log(`${run.issue} ${run.phase}: recorded run ${run.id}, cut off when its Factory process ended (${run.result}).`);
    // A recorded merge can still need local closure after shipping is disabled.
    for (const state of readAutoStates(directory)) {
        try {
            await observeEpic(directory, state.epic, config, overrides.epicWatch);
        }
        catch (error) {
            log(`Epic watch ${state.epic}: ${errorMessage(error)}`);
        }
    }
    if (config.ship) {
        try {
            await (await import('./single.js')).watchSingles(directory, { config, log, ...overrides.ship });
        }
        catch (error) {
            log(`watching shipped issues failed: ${errorMessage(error)}`);
        }
    }
    const board = await (overrides.collectBoard ?? collectBoard)(directory);
    const started = [];
    // Children of an epic run build in their own worktrees under `factory auto`; never in this checkout.
    const managed = autoManagedIssues(directory);
    const slots = overrides.slots ?? machineRunSlots(config);
    for (const card of runnable(board, config)) {
        if (running.size >= config.concurrency)
            break;
        if (running.has(card.id) || managed.has(card.id))
            continue;
        if (card.phase === 'building' && [...running.values()].some((job) => job.phase === 'building'))
            continue;
        // After a transient failure (a locked store, the network, a provider limit) the next run waits out a backoff.
        let wait = 0;
        try {
            wait = retryDelay(directory, card.id, card.phase, Date.now());
        }
        catch { }
        if (wait > 0) {
            log(`${card.id} ${card.phase} retries in ${Math.ceil(wait / 1000)}s after a transient failure.`);
            continue;
        }
        // The machine's slots are shared with epic automation and manual runs; a full pool waits for the next pass.
        const release = slots.tryAcquire(`${card.id} ${card.phase}`);
        if (!release) {
            log(`${card.id} waits for a run slot. ${describeRunSlots(slots)}`);
            break;
        }
        const job = { phase: card.phase, promise: undefined };
        running.set(card.id, job);
        log(`run ${card.id} (${card.phase})`);
        job.promise = (overrides.runPhase ?? runPhase)(directory, card.id, { overrides: { config }, runSlot: 'held' })
            .then((run) => log(`${card.id} ${card.phase}: ${run.result}${run.outcome ? ` (${run.outcome} → ${run.to})` : ''}`))
            .catch((error) => log(`${card.id} ${card.phase}: ${errorMessage(error)}`))
            .finally(() => {
            release();
            running.delete(card.id);
        });
        started.push(card.id);
    }
    return { started, board };
}
export async function runDaemon(directory, { intervalSeconds = 30, once = false, signal, log = console.log, overrides = {} } = {}) {
    const running = new Map();
    // A pid file lets the console say whether a daemon is alive. A `--once` pass is not a daemon.
    let pidFile;
    if (!once) {
        try {
            pidFile = factoryStatePath(directory, DAEMON_FILE);
            writeFileSync(pidFile, `${process.pid}\n`);
        }
        catch {
            pidFile = undefined;
        }
    }
    try {
        do {
            try {
                await tick(directory, { running, overrides, log });
            }
            catch (error) {
                log(`tick failed: ${errorMessage(error)}`);
            }
            if (once || signal?.aborted)
                break;
            await new Promise((resolve) => {
                const timer = setTimeout(resolve, intervalSeconds * 1000);
                signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
            });
        } while (!signal?.aborted);
        await Promise.allSettled([...running.values()].map((job) => job.promise));
    }
    finally {
        if (pidFile)
            rmSync(pidFile, { force: true });
    }
}
export const BOARD_PHASES = PHASES.map((phase) => ({ phase, name: BOARD[phase].name, kind: BOARD[phase].kind }));
