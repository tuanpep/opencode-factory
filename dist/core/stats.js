import { readApprovals } from './approvals.js';
import { isPhase, PHASES } from './board.js';
import { formatCost } from './activity.js';
import { failureCause, isTransientRun, isWorkingPhase, readRuns } from './runner.js';
import { readFactoryEvents } from './state.js';
/** The approval gates a person decides at. */
export const GATES = ['intake', 'plan', 'review', 'done', 'cancel'];
const DAY_MS = 86_400_000;
/** The longest range `computeStats` reads; an older `since` is clamped to it. */
export const MAX_RANGE_DAYS = 366;
const ms = (value) => {
    const parsed = value ? Date.parse(value) : NaN;
    return Number.isFinite(parsed) ? parsed : NaN;
};
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
const eventTime = (event) => ms(event.at ?? event.ts);
/** Nearest-rank percentile of a sorted list, or null when empty. */
export function percentile(sorted, p) {
    if (!sorted.length)
        return null;
    const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
    return sorted[Math.min(rank, sorted.length) - 1] ?? null;
}
const percentiles = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return { count: sorted.length, p50: percentile(sorted, 50), p90: percentile(sorted, 90) };
};
/** `7d`, `24h`, `90m`, `2w`, or an ISO date or time. Throws a readable error for anything else. */
export function parseSince(value, now = new Date()) {
    const text = (value ?? '7d').trim();
    const relative = /^(\d+)\s*([mhdw])$/i.exec(text);
    if (relative) {
        const unit = { m: 60_000, h: 3_600_000, d: DAY_MS, w: 7 * DAY_MS }[relative[2].toLowerCase()];
        return new Date(now.getTime() - Number(relative[1]) * unit);
    }
    const at = Date.parse(text);
    if (!Number.isFinite(at))
        throw new Error(`since must look like 7d, 24h, or an ISO date; it is ${JSON.stringify(text)}.`);
    return new Date(at);
}
function classify(run) {
    if (run.interrupted)
        return 'interrupted';
    if (run.transient)
        return 'transient';
    if (run.result === 'tampered')
        return 'failed';
    if (run.result !== 'no-outcome')
        return 'passed';
    return run.timedOut || (run.exit !== null && run.exit !== 0) ? 'failed' : 'noOutcome';
}
function group(key, runs) {
    const counts = { total: runs.length, passed: 0, failed: 0, noOutcome: 0, transient: 0, interrupted: 0 };
    const durations = [];
    const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    let cost = 0;
    let calls = 0;
    let errors = 0;
    let measured = 0;
    for (const run of runs) {
        counts[classify(run)]++;
        const seconds = (ms(run.endedAt) - ms(run.startedAt)) / 1000;
        if (Number.isFinite(seconds) && seconds >= 0)
            durations.push(Math.round(seconds));
        const usage = run.usage;
        if (!usage)
            continue;
        measured++;
        cost += usage.cost ?? 0;
        calls += usage.tools;
        errors += usage.toolErrors;
        if (usage.tokens)
            for (const name of Object.keys(tokens))
                tokens[name] += usage.tokens[name] ?? 0;
    }
    return {
        key,
        runs: counts,
        durationSeconds: percentiles(durations),
        cost: Math.round(cost * 1e6) / 1e6,
        tokens,
        tools: { calls, errors, rate: calls ? Math.round((errors / calls) * 1e4) / 1e4 : 0, runs: measured },
    };
}
/** The share of model input read from the provider's prompt cache. `input` counts only tokens outside the cache. */
export function cachedShare({ input, cacheRead, cacheWrite }) {
    const all = input + cacheRead + cacheWrite;
    return all ? cacheRead / all : null;
}
const isMove = (event) => typeof event.to === 'string' && event.status !== 'pending' && event.status !== 'rejected';
const PRIMARY_RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/;
const primaryReport = (event) => !event.station && (event.source === 'factory_report_outcome' || event.source === 'submit_plan' || event.source === 'factory_record_review_verdict');
const completedMove = (event) => isPhase(event.to) && !event.station
    && (!event.status || event.status === 'approved') && event.phase !== event.to;
const approvalMove = (event) => Boolean(event.approvedBy || event.approval || event.status === 'approved' || event.source === 'approval');
function recoveryOutcome(run) {
    if (run.result === 'tampered')
        return 'integrity';
    if (run.result === 'moved' || run.result === 'pending-approval')
        return 'reported';
    if (run.result === 'no-outcome')
        return failureCause(run);
    return 'incomplete';
}
function recoveryStats({ runs, events }, from, to) {
    const byIssue = new Map();
    const undatedMoves = new Set();
    const pendingReports = new Map();
    for (const event of events) {
        if (event.status === 'pending' && event.session && primaryReport(event) && isPhase(event.to)) {
            const reports = pendingReports.get(event.session) ?? [];
            reports.push(event);
            pendingReports.set(event.session, reports);
        }
        if (!completedMove(event))
            continue;
        const at = eventTime(event);
        if (!Number.isFinite(at)) {
            undatedMoves.add(event.issue);
            continue;
        }
        if (at > to)
            continue;
        const moves = byIssue.get(event.issue) ?? new Map();
        const move = { at, from: event.phase, to: event.to, session: event.session, approval: event.approval, decision: approvalMove(event) };
        moves.set(JSON.stringify(move), move);
        byIssue.set(event.issue, moves);
    }
    // runs.jsonl contains primary records, not advisory sessions. Match their canonical IDs and
    // deduplicate the fields used here (ledger links, usage and error wording are not identity).
    const byId = new Map();
    for (const run of runs) {
        if (!PRIMARY_RUN_ID.test(run.id) || !isWorkingPhase(run.phase))
            continue;
        const start = ms(run.startedAt);
        const end = ms(run.endedAt);
        const outcome = recoveryOutcome(run);
        const variants = byId.get(run.id) ?? new Map();
        variants.set(JSON.stringify([run.issue, run.phase, start, end, outcome, run.result, run.to]), { run, start, end, outcome });
        byId.set(run.id, variants);
    }
    const timelines = new Map();
    const enqueue = (row, conflict = false) => {
        const timeline = timelines.get(row.run.issue) ?? [];
        timeline.push({ ...row, conflict });
        timelines.set(row.run.issue, timeline);
    };
    for (const variants of byId.values()) {
        const observed = [...variants.values()].filter(({ start, end }) => !(end > to || start > to));
        for (const row of observed)
            enqueue(row, observed.length > 1);
    }
    // A surviving runner failure or primary report can reveal a missing run record,
    // but cannot supply a run duration or failure cause.
    for (const event of events) {
        if (!event.session || !PRIMARY_RUN_ID.test(event.session) || !isWorkingPhase(event.phase) || byId.has(event.session))
            continue;
        const beforeMove = completedMove(event);
        const isReport = primaryReport(event) && ((event.status === 'pending' && isPhase(event.to)) || (beforeMove && !approvalMove(event)));
        const isFailure = event.source === 'runner' && (event.outcome === 'no-outcome' || event.outcome === 'tampered');
        if (!isReport && !isFailure)
            continue;
        const end = eventTime(event);
        if (end > to)
            continue;
        // Assess missing reports before equal-time moves too: a pending report and its
        // approval can share a millisecond, but the report belongs to the source visit.
        enqueue({ run: { id: event.session, issue: event.issue, phase: event.phase }, start: NaN, end, outcome: 'incomplete', beforeMove: isReport });
    }
    const incomplete = new Set();
    const buckets = new Map();
    const bucket = (cause) => {
        const item = buckets.get(cause) ?? { unresolved: 0, seconds: [] };
        buckets.set(cause, item);
        return item;
    };
    for (const [issue, timeline] of timelines) {
        const moves = [...(byIssue.get(issue)?.values() ?? [])].sort((a, b) => a.at - b.at);
        let visit = -1;
        let previousEnd = -Infinity;
        let uncertain = false;
        let open;
        const unresolved = () => {
            if (open && !uncertain && open.end >= from)
                bucket(open.cause).unresolved++;
            open = undefined;
        };
        // An undated primary run cannot be placed in any visit of its issue.
        const undated = timeline.some(({ start, end }) => !Number.isFinite(start) && !Number.isFinite(end));
        const position = ({ start, end }) => Number.isFinite(start) ? start : Number.isFinite(end) ? end : from;
        const sortEnd = ({ end }) => Number.isFinite(end) ? end : -Infinity;
        timeline.sort((a, b) => position(a) - position(b) || Number(Boolean(b.beforeMove)) - Number(Boolean(a.beforeMove)) || sortEnd(a) - sortEnd(b));
        for (const row of timeline) {
            const { run, start, end, outcome, conflict } = row;
            let nextMove = moves[visit + 1];
            while (nextMove && (nextMove.at < position(row) || (nextMove.at === position(row) && (!row.beforeMove || nextMove.from !== run.phase)))) {
                unresolved();
                visit++;
                previousEnd = -Infinity;
                uncertain = false;
                nextMove = moves[visit + 1];
            }
            const entry = moves[visit];
            const exit = moves[visit + 1];
            // Intake sets the initial triage label without recording a move.
            const inVisit = (entry?.to ?? 'triage') === run.phase;
            // A primary report can itself move the issue before the runner finishes. Only that
            // run may use this boundary as its outcome; a manual/approval move is never a recovery.
            const ownMove = exit && run.result === 'moved' && exit.from === run.phase && exit.to === run.to
                && exit.session === run.id && !exit.decision && exit.at <= end && moves[visit + 2]?.at !== exit.at;
            const pending = outcome === 'reported' && (pendingReports.get(run.id) ?? []).some((event) => {
                const at = eventTime(event);
                if (event.issue !== run.issue || event.phase !== run.phase || !(at >= start && at <= end))
                    return false;
                if (!exit || end < exit.at)
                    return true;
                // The decision itself isn't a report. A matched approval may move the card
                // before the primary run ends, but the earlier pending report is still evidence.
                return at <= exit.at && exit.decision && exit.from === run.phase && exit.to === event.to
                    && exit.session === run.id && Boolean(event.approval) && exit.approval === event.approval && moves[visit + 2]?.at !== exit.at;
            });
            if (conflict || !inVisit || undated || undatedMoves.has(issue) || outcome === 'incomplete'
                || !Number.isFinite(start) || !Number.isFinite(end) || end < start || start < previousEnd
                || (entry && moves[visit - 1]?.at === entry.at)
                || (!ownMove && !pending && ((exit && end >= exit.at) || run.result === 'moved'))) {
                // Don't guess whether an unusable attempt started or ended an episode. A later
                // valid report resets the streak, but cannot supply a duration for the uncertain part.
                if (inVisit)
                    uncertain = true;
                if (Math.max(position(row), Number.isFinite(end) ? end : -Infinity) >= from)
                    incomplete.add(run.id);
                continue;
            }
            previousEnd = end;
            if (outcome === 'reported') {
                if (open && !uncertain && open.end >= from)
                    bucket(open.cause).seconds.push(Math.round((end - open.end) / 1000));
                open = undefined;
                uncertain = false;
            }
            else {
                open ??= { cause: outcome, end };
            }
        }
        unresolved();
    }
    if (!buckets.size && !incomplete.size)
        return undefined;
    return {
        incompleteRuns: incomplete.size,
        byCause: [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([cause, { unresolved, seconds }]) => ({
            cause,
            unresolved,
            recoverySeconds: { ...percentiles(seconds), totalSeconds: seconds.reduce((sum, value) => sum + value, 0) },
        })),
    };
}
function flowDays(events, from, to) {
    const moves = new Map();
    for (const event of events) {
        const at = eventTime(event);
        if (!isMove(event) || !Number.isFinite(at))
            continue;
        const list = moves.get(event.issue) ?? [];
        list.push({ at, to: String(event.to) });
        moves.set(event.issue, list);
    }
    for (const list of moves.values())
        list.sort((a, b) => a.at - b.at);
    const flow = [];
    const first = Date.parse(dayOf(from));
    for (let day = first; day <= to; day += DAY_MS) {
        const end = day + DAY_MS - 1;
        const counts = Object.fromEntries(PHASES.map((phase) => [phase, 0]));
        for (const list of moves.values()) {
            let phase;
            for (const move of list)
                if (move.at <= end)
                    phase = move.to;
            if (phase)
                counts[phase] = (counts[phase] ?? 0) + 1;
        }
        flow.push({ day: dayOf(day), counts });
    }
    return flow;
}
/** The gate an approval waited at, from the report it asked about. Null when the report names none. */
export function gateOf(approval) {
    const report = approval.report;
    if (!report)
        return null;
    const outcome = report.outcome;
    const to = report.to;
    if (outcome === 'done')
        return 'done';
    if (outcome === 'cancel')
        return 'cancel';
    if (report.phase === 'intake' && (outcome === 'advance' || to === 'planning'))
        return 'intake';
    if (report.phase === 'planning' && (outcome === 'advance' || to === 'building'))
        return 'plan';
    if (report.phase === 'review' && (outcome === 'approve' || to === 'done'))
        return 'review';
    if (to === 'done')
        return 'done';
    if (to === 'canceled')
        return 'cancel';
    return null;
}
const round6 = (value) => Math.round(value * 1e6) / 1e6;
function failureSignal(run) {
    if (run.result === 'tampered')
        return 'policy';
    if (run.interrupted)
        return 'interrupted';
    if (run.result !== 'no-outcome')
        return undefined;
    if (run.timedOut)
        return 'timeout';
    if (isTransientRun(run))
        return 'infrastructure';
    if (/\b(EPERM|ENOENT|EACCES)\b/.test(run.error ?? ''))
        return 'environment';
    return run.exit === 0 ? 'missingOutcome' : 'unknown';
}
export function computeStats(input, options) {
    const now = options.now ?? new Date();
    const until = options.until ?? now;
    const to = until.getTime();
    // A day-by-day view over many years would be thousands of rows: stay within a year.
    const from = Math.max(options.since.getTime(), to - MAX_RANGE_DAYS * DAY_MS);
    const by = options.by ?? 'phase';
    const inRange = (at) => Number.isFinite(at) && at >= from && at <= to;
    const runs = input.runs.filter((run) => inRange(ms(run.startedAt)));
    let groups;
    if (by === 'phase') {
        const order = new Map(PHASES.map((phase, index) => [phase, index]));
        const phases = [...new Set(runs.map((run) => run.phase))].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99) || a.localeCompare(b));
        groups = phases.map((phase) => group(phase, runs.filter((run) => run.phase === phase)));
    }
    else {
        // Every day of the range, so a quiet day shows as zero instead of a gap.
        groups = [];
        for (let day = Date.parse(dayOf(from)); day <= to; day += DAY_MS) {
            const key = dayOf(day);
            groups.push(group(key, runs.filter((run) => dayOf(ms(run.startedAt)) === key)));
        }
    }
    const perIssue = new Map();
    for (const run of runs)
        if (!run.interrupted && !run.transient)
            perIssue.set(run.issue, (perIssue.get(run.issue) ?? 0) + 1);
    const attemptTotal = [...perIssue.values()].reduce((sum, n) => sum + n, 0);
    const attempts = {
        issues: perIssue.size,
        total: attemptTotal,
        mean: perIssue.size ? Math.round((attemptTotal / perIssue.size) * 100) / 100 : 0,
        max: Math.max(0, ...perIssue.values()),
        top: [...perIssue.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([issue, count]) => ({ issue, attempts: count })),
    };
    const moves = input.events.filter((event) => isMove(event) && inRange(eventTime(event)));
    const reviews = moves.filter((event) => event.phase === 'review' && !event.reviewSkipped && (event.to === 'done' || event.to === 'building'));
    const reworked = reviews.filter((event) => event.to === 'building');
    const rework = {
        count: reworked.length,
        reviews: reviews.length,
        rate: reviews.length ? Math.round((reworked.length / reviews.length) * 1e4) / 1e4 : 0,
        issues: [...new Set(reworked.map((event) => event.issue))].sort(),
    };
    // Lead time: from an issue's first recorded event to its last move to done, for issues finished in the range.
    const firstSeen = new Map();
    const qualification = { qualified: 0, needsRework: 0, unverified: 0, blocked: 0 };
    for (const event of input.events) {
        const at = eventTime(event);
        if (event.station === 'qualification' && inRange(at)
            && (event.verdict === 'qualified' || event.verdict === 'needsRework' || event.verdict === 'unverified')) {
            qualification[event.verdict]++;
            if (event.blocked === true)
                qualification.blocked++;
        }
        if (Number.isFinite(at) && at < (firstSeen.get(event.issue) ?? Infinity))
            firstSeen.set(event.issue, at);
    }
    const checked = input.events.filter((event) => inRange(eventTime(event)));
    const passed = checked.filter((event) => event.station === 'verify' && event.verdict === 'passed').length;
    const failed = checked.filter((event) => event.source === 'auto' && event.outcome === 'verify-failed');
    const checks = { passed, failed: failed.length, issues: [...new Set(failed.map((event) => event.issue))].sort() };
    const doneAt = new Map();
    for (const event of moves)
        if (event.to === 'done')
            doneAt.set(event.issue, Math.max(doneAt.get(event.issue) ?? 0, eventTime(event)));
    const leads = [...doneAt].flatMap(([issue, at]) => {
        const start = firstSeen.get(issue);
        return start === undefined ? [] : [Math.round((at - start) / 1000)];
    });
    const waits = input.approvals.flatMap((approval) => {
        const decided = ms(approval.decidedAt);
        const requested = ms(approval.requestedAt);
        return inRange(decided) && Number.isFinite(requested) && decided >= requested ? [Math.round((decided - requested) / 1000)] : [];
    });
    const waitByGate = new Map(GATES.map((gate) => [gate, { all: [], days: new Map() }]));
    for (const approval of input.approvals) {
        const gate = gateOf(approval);
        const decided = ms(approval.decidedAt);
        const requested = ms(approval.requestedAt);
        if (!gate || !inRange(decided) || !Number.isFinite(requested) || decided < requested)
            continue;
        const entry = waitByGate.get(gate);
        const seconds = Math.round((decided - requested) / 1000);
        entry.all.push(seconds);
        const key = dayOf(decided);
        entry.days.set(key, [...(entry.days.get(key) ?? []), seconds]);
    }
    const gateWait = GATES.map((gate) => {
        const entry = waitByGate.get(gate);
        return {
            gate,
            ...percentiles(entry.all),
            totalSeconds: entry.all.reduce((sum, n) => sum + n, 0),
            byDay: [...entry.days].sort((a, b) => a[0].localeCompare(b[0])).map(([day, values]) => ({ day, ...percentiles(values) })),
        };
    });
    const costPhases = [...new Set(runs.map((run) => run.phase))];
    const costByDayPhase = [];
    for (let day = Date.parse(dayOf(from)); day <= to; day += DAY_MS) {
        const key = dayOf(day);
        const cost = Object.fromEntries(costPhases.map((phase) => [phase, 0]));
        for (const run of runs)
            if (dayOf(ms(run.startedAt)) === key)
                cost[run.phase] = (cost[run.phase] ?? 0) + (run.usage?.cost ?? 0);
        for (const phase of Object.keys(cost))
            cost[phase] = round6(cost[phase]);
        costByDayPhase.push({ day: key, cost });
    }
    const failures = {};
    for (const run of runs) {
        const kind = failureSignal(run);
        if (kind)
            failures[kind] = (failures[kind] ?? 0) + 1;
    }
    const pricedRuns = runs.filter((run) => Number.isFinite(run.usage?.cost)).length;
    const total = group('all', runs);
    const pendingAgeSeconds = percentiles(input.approvals.flatMap((approval) => {
        const age = to - ms(approval.requestedAt);
        return approval.status === 'pending' && age >= 0 ? [Math.round(age / 1000)] : [];
    }));
    const recovery = recoveryStats(input, from, to);
    return {
        ...(qualification.qualified || qualification.needsRework || qualification.unverified ? { qualification } : {}),
        ...(recovery ? { recovery } : {}),
        ...(checks.passed || checks.failed ? { checks } : {}),
        diagnostics: { failures, pendingAgeSeconds, pricedRuns, spendPerDone: runs.length && pricedRuns === runs.length && doneAt.size ? round6(total.cost / doneAt.size) : null },
        since: new Date(from).toISOString(),
        until: until.toISOString(),
        by,
        groups,
        total,
        attempts,
        rework,
        leadTime: percentiles(leads),
        humanWait: { ...percentiles(waits), totalSeconds: waits.reduce((sum, n) => sum + n, 0), pending: input.approvals.filter((approval) => approval.status === 'pending').length },
        gateWait,
        costByDayPhase,
        flow: flowDays(input.events, from, to),
    };
}
/** Reads the state files and computes the stats. Missing files read as empty. */
export function readStats(directory, options) {
    const safe = (fn, fallback) => {
        try {
            return fn();
        }
        catch {
            return fallback;
        }
    };
    return computeStats({ runs: safe(() => readRuns(directory), []), events: safe(() => readFactoryEvents(directory), []), approvals: safe(() => readApprovals(directory), []) }, options);
}
const duration = (seconds) => {
    if (seconds === null)
        return '-';
    if (seconds < 90)
        return `${seconds}s`;
    if (seconds < 5400)
        return `${Math.round(seconds / 60)}m`;
    return `${(seconds / 3600).toFixed(1)}h`;
};
/** A plain-text report for the terminal. */
export function formatStats(stats) {
    const head = ['', 'runs', 'passed', 'failed', 'no outcome', 'transient', 'interrupted', 'p50', 'p90', 'cost', 'cached', 'calls/run', 'tool errors'];
    const share = (rate) => (rate === null ? '-' : `${Math.round(rate * 100)}%`);
    const row = (item) => [item.key, item.runs.total, item.runs.passed, item.runs.failed, item.runs.noOutcome, item.runs.transient, item.runs.interrupted, duration(item.durationSeconds.p50), duration(item.durationSeconds.p90), formatCost(item.cost), share(cachedShare(item.tokens)), item.tools.runs ? Math.round(item.tools.calls / item.tools.runs) : '-', `${item.tools.errors}/${item.tools.calls}`].map(String);
    const table = [head, ...stats.groups.map(row), row(stats.total)];
    const widths = head.map((_, column) => Math.max(...table.map((line) => line[column].length)));
    const lines = table.map((line) => line.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join('  ').trimEnd());
    const percent = (rate) => `${Math.round(rate * 100)}%`;
    return [
        `Factory stats, ${stats.since} to ${stats.until}, by ${stats.by}`,
        '',
        ...lines,
        ...(stats.qualification ? [`Bug proof checks: ${stats.qualification.qualified} qualified, ${stats.qualification.needsRework} need rework, ${stats.qualification.unverified} unverified (${stats.qualification.blocked} blocked)`] : []),
        ...(stats.checks ? [`Checks before review: ${stats.checks.passed} passed, ${stats.checks.failed} failed${stats.checks.issues.length ? ` (${stats.checks.issues.join(', ')})` : ''}. Each failure is a review that did not start, not a proven saving.`] : []),
        ...(stats.diagnostics ? [
            `Range spend per issue reaching done: ${stats.diagnostics.spendPerDone === null ? 'unknown' : formatCost(stats.diagnostics.spendPerDone)} (${stats.diagnostics.pricedRuns}/${stats.total.runs.total} runs priced)`,
            `Pending approval age p90: ${duration(stats.diagnostics.pendingAgeSeconds.p90)}`,
            `Failure signals: ${Object.entries(stats.diagnostics.failures).map(([kind, count]) => `${kind}=${count}`).join(', ') || 'none'}`,
        ] : []),
        ...(stats.recovery ? [
            'Operational recovery (failed run end to next primary outcome, not human time):',
            ...stats.recovery.byCause.map(({ cause, unresolved, recoverySeconds: { count, totalSeconds, p50, p90 } }) => `  ${cause}: ${count} recovered, ${unresolved} unresolved; total ${duration(count ? totalSeconds : null)}, p50 ${duration(p50)}, p90 ${duration(p90)}`),
            `  Incomplete run evidence: ${stats.recovery.incompleteRuns}`,
        ] : []),
        '',
        `Attempts: ${stats.attempts.total} over ${stats.attempts.issues} issues (mean ${stats.attempts.mean}, most ${stats.attempts.max}${stats.attempts.top[0] ? ` on ${stats.attempts.top[0].issue}` : ''})`,
        `Rework: ${stats.rework.count} of ${stats.rework.reviews} reviews sent back to building (${percent(stats.rework.rate)})`,
        `Lead time to done: p50 ${duration(stats.leadTime.p50)}, p90 ${duration(stats.leadTime.p90)} over ${stats.leadTime.count} issues`,
        `Waiting for a person: p50 ${duration(stats.humanWait.p50)}, p90 ${duration(stats.humanWait.p90)} over ${stats.humanWait.count} approvals (${stats.humanWait.pending} still pending)`,
        '',
        ...gateLines(stats.gateWait),
    ].join('\n');
}
const GATE_NAME = { intake: 'intake to planning', plan: 'plan approval', review: 'review approval', done: 'done', cancel: 'cancel' };
function gateLines(gates) {
    const rows = gates.map((item) => [GATE_NAME[item.gate], String(item.count), duration(item.p50), duration(item.p90)]);
    const head = ['Waiting by gate', 'approvals', 'p50', 'p90'];
    const table = [head, ...rows];
    const widths = head.map((_, column) => Math.max(...table.map((line) => line[column].length)));
    return table.map((line) => line.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join('  ').trimEnd());
}
