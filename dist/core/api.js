// The versioned JSON and SSE API of `factory serve` (/api/v1). A console imports these types from
// `opencode-factory/api`. This file has no side effects: the diff and the ring buffer are pure, so tests need no HTTP.
export const API_VERSION = 1;
export function snapshotOf(input) {
    const snapshot = { eventCount: input.events.length, approvals: {}, runs: {}, activity: {}, stuck: {}, children: {}, ships: {} };
    for (const approval of input.approvals)
        snapshot.approvals[approval.id] = approval.status;
    for (const run of input.active) {
        snapshot.runs[run.id] = run.issue;
        if (run.activity)
            snapshot.activity[run.id] = run.activity.updatedAt;
        if (run.stuck)
            snapshot.stuck[run.id] = run.stuck;
        if (run.activity?.permission)
            (snapshot.permissions ??= {})[run.id] = JSON.stringify(run.activity.permission);
        if (run.activity?.retry)
            (snapshot.retries ??= {})[run.id] = String(run.activity.retry.attempt);
    }
    for (const state of input.epics)
        for (const child of Object.values(state.children))
            snapshot.children[`${state.epic}/${child.issue}`] = JSON.stringify(child);
    for (const state of input.epics)
        if (state.ship)
            (snapshot.ships ??= {})[state.epic] = JSON.stringify({ ...state.ship, updatedAt: undefined });
    return snapshot;
}
const text = (value) => (typeof value === 'string' ? value : undefined);
/** A board move: it names the phase it ends in and is not an approval request or a rejection. */
export function isPhaseMove(event) {
    return typeof event.to === 'string' && event.status !== 'pending' && event.status !== 'rejected';
}
export function phaseMoved(event) {
    return {
        issue: event.issue, from: event.phase, to: String(event.to), outcome: event.outcome, reason: event.reason,
        at: event.at ?? event.ts, session: event.session, agent: event.agent, source: event.source, approvedBy: text(event.approvedBy),
    };
}
/**
 * Compares the last snapshot with a fresh read and returns the events in between, plus the new snapshot. With no
 * previous snapshot it only baselines: a client fetches the snapshots first, so nothing needs replaying.
 */
export function diffApi(prev, input) {
    const next = snapshotOf(input);
    if (!prev)
        return { events: [], next };
    const events = [];
    // The log shrank (someone reset it): nothing new to report; the count restarts.
    if (input.events.length > prev.eventCount) {
        for (const event of input.events.slice(prev.eventCount))
            if (isPhaseMove(event))
                events.push({ event: 'phase.moved', data: phaseMoved(event) });
    }
    for (const approval of input.approvals) {
        const before = prev.approvals[approval.id];
        if (before === undefined)
            events.push(approval.status === 'pending' ? { event: 'approval.requested', data: approval } : { event: 'approval.decided', data: approval });
        else if (before === 'pending' && approval.status !== 'pending')
            events.push({ event: 'approval.decided', data: approval });
    }
    const active = new Map(input.active.map((run) => [run.id, run]));
    for (const run of input.active)
        if (!(run.id in prev.runs))
            events.push({ event: 'run.started', data: toActiveRun(run) });
    for (const [id, issue] of Object.entries(prev.runs)) {
        if (!active.has(id))
            events.push({ event: 'run.ended', data: { run: id, issue, record: input.runs.find((run) => run.id === id) } });
    }
    for (const run of input.active) {
        if (run.activity && prev.activity[run.id] !== run.activity.updatedAt)
            events.push({ event: 'run.activity', data: { run: run.id, issue: run.issue, activity: run.activity } });
        // A snapshot built without these maps reads as empty.
        const permission = run.activity?.permission;
        if (permission && prev.permissions?.[run.id] !== next.permissions?.[run.id])
            events.push({ event: 'run.permission', data: { run: run.id, issue: run.issue, permission } });
        const retry = run.activity?.retry;
        if (retry && prev.retries?.[run.id] !== next.retries?.[run.id])
            events.push({ event: 'run.retry', data: { run: run.id, issue: run.issue, retry } });
        if (run.stuck && prev.stuck[run.id] !== run.stuck)
            events.push({ event: 'run.stuck', data: { run: run.id, issue: run.issue, reason: run.stuck } });
    }
    for (const state of input.epics) {
        for (const child of Object.values(state.children)) {
            const before = prev.children[`${state.epic}/${child.issue}`];
            if (before !== next.children[`${state.epic}/${child.issue}`])
                events.push({ event: 'epic.child', data: { epic: state.epic, issue: child.issue, child } });
        }
        if (state.ship && prev.ships?.[state.epic] !== next.ships?.[state.epic])
            events.push({ event: 'epic.ship', data: { epic: state.epic, ship: state.ship } });
    }
    return { events, next };
}
function toActiveRun(run) {
    const { id, issue, phase, startedAt, log, workdir, pid, session } = run;
    return { id, issue, phase, startedAt, log, workdir, pid, ...(session ? { session } : {}) };
}
/** The last events, each with an id that rises by one. Ids restart at 1 with the server process. */
export class EventBuffer {
    items = [];
    last = 0;
    capacity;
    constructor(capacity = 500) {
        this.capacity = capacity;
    }
    /** The id of the newest event, or 0 when there has been none. */
    get lastId() {
        return this.last;
    }
    push(drafts) {
        const added = drafts.map((draft) => ({ ...draft, id: ++this.last }));
        this.items.push(...added);
        if (this.items.length > this.capacity)
            this.items.splice(0, this.items.length - this.capacity);
        return added;
    }
    /** The events after `lastEventId`, or a resync when that id fell out of the buffer or comes from another process. */
    since(lastEventId) {
        if (lastEventId > this.last)
            return { kind: 'resync' };
        if (lastEventId === this.last)
            return { kind: 'events', events: [] };
        const oldest = this.items[0];
        if (!oldest || lastEventId < oldest.id - 1)
            return { kind: 'resync' };
        return { kind: 'events', events: this.items.filter((item) => item.id > lastEventId) };
    }
}
/** One SSE message. */
export function formatSse(event) {
    return `id: ${event.id}\nevent: ${event.event}\ndata: ${JSON.stringify(event.data ?? {})}\n\n`;
}
/** A client's `Last-Event-ID` header or `lastEventId` query value as a number, or undefined when absent or not one. */
export function parseLastEventId(value) {
    const raw = Array.isArray(value) ? value[0] : value;
    if (raw === undefined || raw === null || !/^\d{1,15}$/.test(raw.trim()))
        return undefined;
    return Number(raw.trim());
}
