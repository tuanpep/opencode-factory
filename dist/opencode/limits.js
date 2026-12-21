// Runtime limits on the child sessions Factory runs at once.
// A `subagent` call counts from `execute.before` until `execute.after`. The host returns from it at once and runs the
// child in the background, so the child session then counts until it goes idle, as station sessions do.
import { isRecord } from '../core/types.js';
const agentLimits = Object.freeze({ research: 2, worker: 3 });
export const limits = Object.freeze({ total: 4, agents: agentLimits });
const limitedAgents = new Set(['factory']);
const states = new WeakMap();
function parentsFor(ctx) {
    let parents = states.get(ctx);
    if (!parents) {
        parents = new Map();
        states.set(ctx, parents);
    }
    return parents;
}
function parentState(ctx, parentID) {
    const parents = parentsFor(ctx);
    let parent = parents.get(parentID);
    if (!parent) {
        parent = { running: new Map(), children: new Map() };
        parents.set(parentID, parent);
    }
    return parent;
}
// A resumed child keeps the `time.idle` of its last round, so it is idle only when that is newer than `time.busy`.
function finished(session) {
    if (!session || session.time?.archived)
        return true;
    const { busy, idle } = session.time ?? {};
    return Boolean(idle) && !(Number(busy) > Number(idle));
}
async function prune(ctx, parent) {
    await Promise.all([...parent.children].map(async ([childID, generation]) => {
        if (generation.pending?.size)
            return;
        let session;
        try {
            session = await ctx.session.get({ sessionID: childID });
        }
        catch (error) {
            // A service or transport failure is not evidence that the child is gone.
            if (!isRecord(error) || error._tag !== 'SessionNotFoundError' || error.sessionID !== childID)
                return;
        }
        if (finished(session) && parent.children.get(childID) === generation)
            parent.children.delete(childID);
    }));
}
function counts(parent) {
    const agents = [...parent.running.values(), ...[...parent.children.values()].map(({ agent }) => agent)];
    const byAgent = {};
    for (const agent of agents)
        byAgent[agent] = (byAgent[agent] ?? 0) + 1;
    return { total: agents.length, byAgent };
}
function check(parent, agent) {
    const { total, byAgent } = counts(parent);
    if (total >= limits.total) {
        throw new Error(`Factory already has ${total} active child sessions (limit ${limits.total}). Wait for a result before starting another.`);
    }
    const cap = limits.agents[agent];
    if (cap !== undefined && (byAgent[agent] ?? 0) >= cap) {
        throw new Error(`Factory already has ${byAgent[agent]} active @${agent} sessions (limit ${cap}). Wait for a result before starting another.`);
    }
}
// Reserve before yielding to session creation. Settlement either tracks the started child or frees the slot.
export async function reserveChildCapacity(ctx, parentID, agent) {
    const parent = parentState(ctx, parentID);
    await prune(ctx, parent);
    check(parent, agent);
    const reservation = Symbol(agent);
    parent.running.set(reservation, agent);
    return (childID) => {
        if (parent.running.delete(reservation) && childID)
            parent.children.set(childID, { agent });
    };
}
export function childSessionID(result) {
    const { metadata, content } = (result ?? {});
    const id = metadata?.sessionID;
    if (typeof id === 'string' && id)
        return id;
    const text = typeof content === 'string'
        ? content
        : Array.isArray(content)
            ? content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
            : '';
    return /sessionID:\s*([A-Za-z0-9_-]+)/.exec(text)?.[1];
}
const inputRecord = (input) => (isRecord(input) ? input : {});
export async function registerFactoryLimits(ctx) {
    if (!ctx.tool?.hook)
        return;
    await ctx.tool.hook('execute.before', async (event) => {
        if (event.tool !== 'subagent' || !limitedAgents.has(event.agent))
            return;
        const input = inputRecord(event.input);
        const agent = typeof input.agent === 'string' ? input.agent : 'unknown';
        const parent = parentState(ctx, event.sessionID);
        await prune(ctx, parent);
        // Continuing a child that is already counted does not add a session.
        if (typeof input.sessionID === 'string') {
            const tracked = parent.children.get(input.sessionID);
            if (tracked) {
                const pending = tracked.pending ?? new Set();
                pending.add(event.id);
                parent.children.set(input.sessionID, { agent: tracked.agent, pending });
                return;
            }
        }
        check(parent, agent);
        parent.running.set(event.id, agent);
    });
    await ctx.tool.hook('execute.after', (event) => {
        if (event.tool !== 'subagent' || !limitedAgents.has(event.agent))
            return;
        const parent = parentsFor(ctx).get(event.sessionID);
        if (!parent)
            return;
        for (const child of parent.children.values()) {
            if (child.pending?.delete(event.id))
                return;
        }
        const agent = parent.running.get(event.id);
        if (agent === undefined || !parent.running.delete(event.id))
            return;
        if (event.status !== 'completed')
            return;
        const childID = childSessionID(event.result);
        if (childID)
            parent.children.set(childID, { agent });
    });
}
