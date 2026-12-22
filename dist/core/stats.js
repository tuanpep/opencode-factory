import { readApprovals } from './approvals.js';
import { PHASES } from './board.js';
import { formatCost } from './activity.js';
import { isTransientRun, readRuns } from './runner.js';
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
    for (const run of runs) {
        counts[classify(run)]++;
        const seconds = (ms(run.endedAt) - ms(run.startedAt)) / 1000;
        if (Number.isFinite(seconds) && seconds >= 0)
            durations.push(Math.round(seconds));
        const usage = run.usage;
        if (!usage)
            continue;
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
        tools: { calls, errors, rate: calls ? Math.round((errors / calls) * 1e4) / 1e4 : 0 },
    };
}
const isMove = (event) => typeof event.to === 'string' && event.status !== 'pending' && event.status !== 'rejected';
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
    const reviews = moves.filter((event) => event.phase === 'review' && (event.to === 'done' || event.to === 'building'));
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
    return {
        ...(qualification.qualified || qualification.needsRework || qualification.unverified ? { qualification } : {}),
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
    const head = ['', 'runs', 'passed', 'failed', 'no outcome', 'transient', 'interrupted', 'p50', 'p90', 'cost', 'tool errors'];
    const row = (item) => [item.key, item.runs.total, item.runs.passed, item.runs.failed, item.runs.noOutcome, item.runs.transient, item.runs.interrupted, duration(item.durationSeconds.p50), duration(item.durationSeconds.p90), formatCost(item.cost), `${item.tools.errors}/${item.tools.calls}`].map(String);
    const table = [head, ...stats.groups.map(row), row(stats.total)];
    const widths = head.map((_, column) => Math.max(...table.map((line) => line[column].length)));
    const lines = table.map((line) => line.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join('  ').trimEnd());
    const percent = (rate) => `${Math.round(rate * 100)}%`;
    return [
        `Factory stats, ${stats.since} to ${stats.until}, by ${stats.by}`,
        '',
        ...lines,
        ...(stats.qualification ? [`Bug proof checks: ${stats.qualification.qualified} qualified, ${stats.qualification.needsRework} need rework, ${stats.qualification.unverified} unverified (${stats.qualification.blocked} blocked)`] : []),
        ...(stats.diagnostics ? [
            `Range spend per issue reaching done: ${stats.diagnostics.spendPerDone === null ? 'unknown' : formatCost(stats.diagnostics.spendPerDone)} (${stats.diagnostics.pricedRuns}/${stats.total.runs.total} runs priced)`,
            `Pending approval age p90: ${duration(stats.diagnostics.pendingAgeSeconds.p90)}`,
            `Failure signals: ${Object.entries(stats.diagnostics.failures).map(([kind, count]) => `${kind}=${count}`).join(', ') || 'none'}`,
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
