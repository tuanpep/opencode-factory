import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ACTIVITY_FILE, HOST_ACTIVITY_FILE, mergeActivity, readActivityFile } from './activity.js';
import { pendingApprovals } from './approvals.js';
import { autoManagedIssues, autoRunning, epicShippingPending, previewEpic, readAutoState, readAutoStates, realAutoBeads, } from './auto.js';
import { phaseOf } from './board.js';
import { readFactoryConfig, resolvePhaseLimit } from './config.js';
import { isWorkingPhase, readActiveRuns, readRuns } from './runner.js';
import { machineRunSlots, slotUsage } from './slots.js';
import { DAEMON_FILE, factoryStatePath, readFactoryEvents } from './state.js';
import { errorMessage } from './types.js';
import { runGit } from './worktree.js';
/** Epic children whose review approval the merge queue settles itself; they are not waiting for a person. */
export function mergeQueueIssues(directory) {
    const ids = new Set();
    for (const state of readAutoStates(directory)) {
        if (state.status === 'finished')
            continue;
        for (const child of Object.values(state.children))
            if (!child.merged && !child.dropped && !child.hold)
                ids.add(child.issue);
    }
    return ids;
}
/**
 * Approvals a person must decide: everything except an automated child's review approval, which the merge queue
 * settles, and, under autoApprove, any approval of an issue an automation owns, which Factory decides itself.
 */
export function personApprovals(approvals, queued, owned = new Set()) {
    return approvals.filter((approval) => {
        const issue = approval.report?.issue;
        if (owned.has(issue))
            return false;
        return !(queued.has(issue) && approval.report?.phase === 'review' && approval.report?.outcome === 'approve');
    });
}
/** Issues whose approvals Factory decides itself: those an unfinished automation owns, when autoApprove is on. */
export function autoDecidedIssues(directory, deps = {}) {
    try {
        return configFor(directory, deps).autoApprove ? autoManagedIssues(directory) : new Set();
    }
    catch {
        return new Set();
    }
}
const configFor = (directory, deps) => {
    if (deps.config)
        return deps.config;
    try {
        return readFactoryConfig(directory, { requireTest: false });
    }
    catch {
        return readFactoryConfig('/', { requireTest: false });
    }
};
/** The live activity of a run: the runner's stream merged with the plugin's host events. */
export function readRunActivity(directory, run) {
    try {
        return mergeActivity(readActivityFile(factoryStatePath(directory, ACTIVITY_FILE(run))), readActivityFile(factoryStatePath(directory, HOST_ACTIVITY_FILE(run))));
    }
    catch {
        return undefined;
    }
}
// Gas Town's rule of thumb: a worker that holds work but writes nothing for a while is stuck. The run's activity
// sharpens it: a provider retry is waiting, not stuck, and a permission request in a headless run never gets an answer.
export function runHealth(directory, deps = {}) {
    const config = configFor(directory, deps);
    const now = (deps.now ?? (() => new Date()))().getTime();
    return readActiveRuns(directory).map((run) => {
        const primary = run.primaryStartedAt !== null;
        const activity = primary ? readRunActivity(directory, run.id) : undefined;
        let touched = Date.parse(run.primaryStartedAt ?? run.startedAt);
        try {
            touched = Math.max(touched, statSync(run.log).mtimeMs);
        }
        catch { }
        const updated = activity ? Date.parse(activity.updatedAt) : NaN;
        if (Number.isFinite(updated))
            touched = Math.max(touched, updated);
        const idleSeconds = Math.max(0, Math.round((now - touched) / 1000));
        const elapsedSeconds = Math.max(0, Math.round((now - Date.parse(run.startedAt)) / 1000));
        const timeoutSeconds = resolvePhaseLimit(config, isWorkingPhase(run.phase) ? run.phase : undefined, 'phaseTimeoutSeconds');
        const pastTimeout = now - Date.parse(run.primaryStartedAt ?? run.startedAt) > timeoutSeconds * 1000;
        const stuck = !primary ? undefined : pastTimeout
            ? `running past its ${Math.round(timeoutSeconds / 60)}-minute limit`
            : activity?.state === 'blocked'
                ? `waiting on permission ${activity.permission?.action ?? 'request'}, which nobody can answer in a headless run`
                : activity?.state === 'retrying'
                    ? undefined
                    : idleSeconds > config.stuckMinutes * 60
                        ? `no output for ${Math.round(idleSeconds / 60)} minutes`
                        : undefined;
        return { ...run, ...(!primary && run.session ? { session: undefined } : {}), idleSeconds, elapsedSeconds, stuck, activity };
    });
}
export function epicSummaries(directory) {
    return readAutoStates(directory).map((state) => {
        const children = Object.values(state.children);
        const running = safe(() => autoRunning(directory, state.epic), false);
        const open = children.some((child) => !child.merged && !child.dropped && !child.hold);
        return {
            state, running,
            merged: children.filter((child) => child.merged).length,
            held: children.filter((child) => child.hold && !child.merged && !child.dropped).length,
            started: children.length,
            planned: state.planned?.length ?? 0,
            stopped: state.status === 'running' && !running && open,
        };
    });
}
const depsOf = (issue) => (Array.isArray(issue.dependencies) ? issue.dependencies : [])
    .filter((dep) => dep?.type === 'blocks' && typeof dep.depends_on_id === 'string')
    .map((dep) => dep.depends_on_id);
/** Open Beads epics, with child counts and whether Factory has started them. Uses one `bd list` read. */
export async function collectOpenEpics(directory, deps = {}) {
    const beads = deps.beads ?? realAutoBeads;
    if (!beads.list)
        throw new Error('Beads list is unavailable.');
    const issues = await beads.list(directory);
    const summaries = new Map(epicSummaries(directory).map((summary) => [summary.state.epic, summary]));
    const counts = new Map();
    for (const issue of issues) {
        const parent = typeof issue.parent === 'string' ? issue.parent : undefined;
        if (!parent || issue.issue_type === 'epic')
            continue;
        const count = counts.get(parent) ?? { open: 0, total: 0 };
        count.total += 1;
        if (issue.status !== 'closed')
            count.open += 1;
        counts.set(parent, count);
    }
    return issues
        .filter((issue) => issue.issue_type === 'epic' && issue.status !== 'closed')
        .map((issue) => {
        const summary = summaries.get(issue.id);
        const count = counts.get(issue.id) ?? { open: 0, total: 0 };
        return {
            id: issue.id,
            title: issue.title ?? summary?.state.title ?? '',
            priority: typeof issue.priority === 'number' ? issue.priority : 2,
            status: issue.status ?? 'open',
            openChildren: count.open,
            totalChildren: count.total,
            started: summary !== undefined,
            running: summary?.running ?? false,
            stopped: summary?.stopped ?? false,
        };
    })
        .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}
export async function collectEpic(directory, epic, deps = {}) {
    const beads = deps.beads ?? realAutoBeads;
    const state = readAutoState(directory, epic);
    const problems = [];
    const running = safe(() => autoRunning(directory, epic), false);
    let issue;
    let children = [];
    const waveOf = new Map();
    try {
        issue = await beads.show(directory, epic);
        children = (await beads.children(directory, epic)).filter((child) => child.issue_type !== 'epic');
        const swarm = await beads.swarm(directory, epic);
        for (const front of swarm.ready_fronts ?? [])
            for (const id of front.issues)
                waveOf.set(id, front.wave + 1);
    }
    catch (error) {
        problems.push(`Beads: ${errorMessage(error)}`);
    }
    const approvals = safe(() => pendingApprovals(directory), []);
    const health = runHealth(directory, deps);
    const events = safe(() => readFactoryEvents(directory), []);
    const closed = new Set(children.filter((child) => child.status === 'closed').map((child) => child.id));
    const rows = children.map((child) => {
        const managed = state?.children[child.id];
        const run = health.find((item) => item.issue === child.id);
        const phase = phaseOf(child.labels);
        const childDeps = depsOf(child);
        const status = managed?.merged
            ? 'merged'
            : managed?.dropped
                ? 'canceled'
                : managed?.hold
                    ? 'held'
                    : run
                        ? (run.phase === 'review' ? 'review' : 'building')
                        : managed && approvals.some((item) => item.report.issue === child.id && item.report.phase === 'review' && item.report.outcome === 'approve')
                            ? 'queued'
                            : managed && (phase === 'building' || phase === 'review')
                                ? phase
                                : managed
                                    ? (child.status === 'closed' || phase === 'done' ? 'closed' : 'waiting')
                                    : child.status === 'closed'
                                        ? 'closed'
                                        : state && !state.planned?.includes(child.id)
                                            ? 'not approved'
                                            : childDeps.every((id) => closed.has(id))
                                                ? 'ready'
                                                : 'waiting';
        const attempts = events.filter((event) => event.issue === child.id && event.outcome === 'no-outcome').length;
        return { id: child.id, title: child.title ?? '', wave: waveOf.get(child.id), status, phase, deps: childDeps, child: managed, run, attempts };
    });
    rows.sort((a, b) => (a.wave ?? 99) - (b.wave ?? 99) || a.id.localeCompare(b.id));
    const unapproved = rows.filter((row) => row.status !== 'closed' && row.status !== 'merged' && !row.child && !state?.planned?.includes(row.id)).map((row) => row.id);
    let preview;
    if (!state || state.status === 'finished' || unapproved.length) {
        try {
            preview = await previewEpic(directory, epic, { beads, ...(deps.config ? { config: deps.config } : {}) });
        }
        catch (error) {
            problems.push(errorMessage(error));
        }
    }
    const open = Object.values(state?.children ?? {}).some((child) => !child.merged && !child.dropped && !child.hold);
    const config = deps.config ?? readFactoryConfig(directory, { requireTest: false });
    const shippingPending = epicShippingPending(state, config);
    return {
        epic, title: issue?.title ?? state?.title ?? '', state, running, stopped: state?.status === 'running' && !running && open,
        rows, waves: Math.max(0, ...rows.map((row) => row.wave ?? 0)), preview, unapproved, shippingPending, problems,
    };
}
const LIMIT = 200_000;
function readCapped(path, limit = 40_000) {
    try {
        const text = readFileSync(path, 'utf8');
        return text.length > limit ? `${text.slice(0, limit)}\n… (cut at ${limit} characters)` : text;
    }
    catch {
        return undefined;
    }
}
export async function collectIssue(directory, id, deps = {}) {
    const beads = deps.beads ?? realAutoBeads;
    const problems = [];
    let issue;
    try {
        issue = await beads.show(directory, id);
    }
    catch (error) {
        problems.push(`Beads: ${errorMessage(error)}`);
    }
    const owner = readAutoStates(directory).find((state) => state.children[id]);
    const child = owner?.children[id];
    const toplevel = runGit(directory, ['rev-parse', '--show-toplevel']).stdout.trim() || directory;
    const plan = (child && readCapped(join(child.worktree, '.factory', 'plans', `${id}.md`))) ?? readCapped(join(toplevel, '.factory', 'plans', `${id}.md`));
    let diff;
    let untracked = [];
    if (child && child.base && existsSync(child.worktree)) {
        diff = runGit(child.worktree, ['diff', '--no-color', child.base]).stdout;
        untracked = runGit(child.worktree, ['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean);
    }
    else if (child?.merged) {
        diff = runGit(toplevel, ['diff', '--no-color', `${child.merged}^1`, child.merged]).stdout;
    }
    if (diff && diff.length > LIMIT)
        diff = `${diff.slice(0, LIMIT)}\n… (diff cut at ${LIMIT} characters)`;
    return {
        id, issue, phase: phaseOf(issue?.labels),
        events: safe(() => readFactoryEvents(directory), []).filter((event) => event.issue === id),
        runs: safe(() => readRuns(directory), []).filter((run) => run.issue === id).reverse(),
        ...(() => {
            const mine = safe(() => pendingApprovals(directory), []).filter((approval) => approval.report.issue === id);
            const approvals = personApprovals(mine, mergeQueueIssues(directory), autoDecidedIssues(directory, deps));
            return { approvals, queued: approvals.length < mine.length };
        })(),
        run: runHealth(directory, deps).find((run) => run.issue === id),
        epic: owner?.epic, child, plan, diff, untracked, problems,
    };
}
const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/;
/** The log file of a run Factory recorded; any other name is refused. */
export function runLogPath(directory, run) {
    if (!RUN_ID.test(run))
        return undefined;
    const path = factoryStatePath(directory, `runs/${run}.log`);
    return existsSync(path) ? path : undefined;
}
/** True while the run's active record exists in `root`/runs; reads one small file, no git. */
export function runIsActive(root, run) {
    const dir = join(root, 'runs');
    try {
        return readdirSync(dir).some((name) => name.endsWith('.active.json') && readFileSync(join(dir, name), 'utf8').includes(`"${run}"`));
    }
    catch {
        return false;
    }
}
// Active runs refresh every poll, so only their start/end markers need fingerprinting.
export function stateSignature(root) {
    const parts = [];
    const add = (path) => {
        try {
            const stat = statSync(path);
            parts.push(`${path}:${stat.size}:${stat.mtimeMs}`);
        }
        catch { }
    };
    for (const name of ['events.jsonl', 'runs.jsonl', 'approvals.json'])
        add(join(root, name));
    for (const sub of ['auto', 'runs']) {
        const dir = join(root, sub);
        try {
            for (const name of readdirSync(dir)) {
                if (sub === 'runs' ? name.endsWith('.active.json') : name.endsWith('.json') || name.endsWith('.lock'))
                    add(join(dir, name));
            }
        }
        catch { }
    }
    return parts.join('|');
}
/** The Factory state folder, or undefined outside a Git checkout. */
export function stateRoot(directory) {
    try {
        return factoryStatePath(directory, '.');
    }
    catch {
        return undefined;
    }
}
function safe(fn, fallback) {
    try {
        return fn();
    }
    catch {
        return fallback;
    }
}
// Beads reads spawn `bd`, which is slow and blocks the server; pages and live refreshes share answers for a few
// seconds. Any write clears the cache.
export function cachedBeads(base, ttlMs = 3000, now = Date.now) {
    const cache = new Map();
    const read = (name, fn) => (...args) => {
        const key = `${name}\0${args.slice(1).join('\0')}`;
        const hit = cache.get(key);
        // A read still in flight is shared, however long Beads takes, so a slow store does not pile up `bd` processes.
        // An answer is kept for ttlMs after it arrives.
        if (hit && (hit.value instanceof Promise || now() - hit.at < ttlMs))
            return hit.value;
        const value = fn(...args);
        cache.set(key, { at: now(), value });
        if (value instanceof Promise) {
            value.then((resolved) => {
                if (cache.get(key)?.value === value)
                    cache.set(key, { at: now(), value: resolved });
            }, () => {
                if (cache.get(key)?.value === value)
                    cache.delete(key);
            });
        }
        return value;
    };
    const write = (fn) => (...args) => {
        cache.clear();
        return fn(...args);
    };
    return {
        show: read('show', base.show.bind(base)),
        children: read('children', base.children.bind(base)),
        swarm: read('swarm', base.swarm.bind(base)),
        ready: read('ready', base.ready.bind(base)),
        ...(base.showMany ? { showMany: read('showMany', base.showMany.bind(base)) } : {}),
        ...(base.list ? { list: read('list', base.list.bind(base)) } : {}),
        isReady: base.isReady.bind(base),
        claim: write(base.claim.bind(base)),
        claimAs: write(base.claimAs.bind(base)),
        addLabel: write(base.addLabel.bind(base)),
        removeLabel: write(base.removeLabel.bind(base)),
        close: write(base.close.bind(base)),
        reopen: write(base.reopen.bind(base)),
    };
}
// Slot owners are `<issue> <phase>` (daemon, manual run) or `<epic>/<issue> <phase>` (epic automation).
const OWNER = /^(?:(\S+)\/)?(\S+) (\S+)$/;
function pidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === 'EPERM';
    }
}
/** How full the machine is: run slots, epics running or stopped, and whether a daemon process is alive. */
export function collectCapacity(directory, deps = {}) {
    const config = configFor(directory, deps);
    const usage = slotUsage(machineRunSlots(config, deps.env ?? process.env));
    const active = safe(() => readActiveRuns(directory), []);
    const holders = usage.holders.map((holder) => {
        const match = OWNER.exec(holder.owner);
        const issue = match?.[2];
        const run = active.find((item) => item.issue === issue && item.phase === match?.[3]);
        return { ...holder, run: run?.id, issue, epic: match?.[1] };
    });
    const summaries = safe(() => epicSummaries(directory), []);
    let pid;
    try {
        const value = Number(readFileSync(factoryStatePath(directory, DAEMON_FILE), 'utf8'));
        if (Number.isInteger(value) && value > 0)
            pid = value;
    }
    catch { }
    const alive = pid !== undefined && pidAlive(pid);
    return {
        slots: { limit: usage.limit, used: usage.used, holders, stale: usage.stale },
        limits: {
            maxAttempts: config.maxAttempts, maxMergeAttempts: config.maxMergeAttempts, fixAttempts: config.ship?.fixAttempts ?? 0,
            ...(config.phaseLimits ? { phaseLimits: config.phaseLimits } : {}),
        },
        epics: { running: summaries.filter((item) => item.running).length, stopped: summaries.filter((item) => item.stopped).length, total: summaries.length },
        daemon: { alive, pid: alive ? pid : undefined },
    };
}
