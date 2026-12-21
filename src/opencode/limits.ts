// Runtime limits on the child sessions Factory runs at once.
// A `subagent` call counts from `execute.before` until `execute.after`. The host returns from it at once and runs the
// child in the background, so the child session then counts until it goes idle, as station sessions do.
import { isRecord } from '../core/types.ts'
import type { HostContext, HostSession } from './host.ts'

const agentLimits: Readonly<Record<string, number>> = Object.freeze({ research: 2, worker: 3 })
export const limits = Object.freeze({ total: 4, agents: agentLimits })
const limitedAgents = new Set(['factory'])

interface ParentState {
  /** `subagent` calls and station starts in flight, by call ID or reservation. */
  running: Map<string | symbol, string>
  /** Child sessions not yet known to be idle, by session ID. */
  children: Map<string, { agent: string; pending?: Set<string> }>
}

const states = new WeakMap<HostContext, Map<string, ParentState>>()

function parentsFor(ctx: HostContext): Map<string, ParentState> {
  let parents = states.get(ctx)
  if (!parents) {
    parents = new Map()
    states.set(ctx, parents)
  }
  return parents
}

function parentState(ctx: HostContext, parentID: string): ParentState {
  const parents = parentsFor(ctx)
  let parent = parents.get(parentID)
  if (!parent) {
    parent = { running: new Map(), children: new Map() }
    parents.set(parentID, parent)
  }
  return parent
}

// A resumed child keeps the `time.idle` of its last round, so it is idle only when that is newer than `time.busy`.
function finished(session: HostSession | undefined): boolean {
  if (!session || session.time?.archived) return true
  const { busy, idle } = session.time ?? {}
  return Boolean(idle) && !(Number(busy) > Number(idle))
}

async function prune(ctx: HostContext, parent: ParentState): Promise<void> {
  await Promise.all(
    [...parent.children].map(async ([childID, generation]) => {
      if (generation.pending?.size) return
      let session: HostSession | undefined
      try {
        session = await ctx.session.get({ sessionID: childID })
      } catch (error) {
        // A service or transport failure is not evidence that the child is gone.
        if (!isRecord(error) || error._tag !== 'SessionNotFoundError' || error.sessionID !== childID) return
      }
      if (finished(session) && parent.children.get(childID) === generation) parent.children.delete(childID)
    }),
  )
}

function counts(parent: ParentState) {
  const agents = [...parent.running.values(), ...[...parent.children.values()].map(({ agent }) => agent)]
  const byAgent: Record<string, number> = {}
  for (const agent of agents) byAgent[agent] = (byAgent[agent] ?? 0) + 1
  return { total: agents.length, byAgent }
}

function check(parent: ParentState, agent: string): void {
  const { total, byAgent } = counts(parent)
  if (total >= limits.total) {
    throw new Error(`Factory already has ${total} active child sessions (limit ${limits.total}). Wait for a result before starting another.`)
  }
  const cap = limits.agents[agent]
  if (cap !== undefined && (byAgent[agent] ?? 0) >= cap) {
    throw new Error(`Factory already has ${byAgent[agent]} active @${agent} sessions (limit ${cap}). Wait for a result before starting another.`)
  }
}

// Reserve before yielding to session creation. Settlement either tracks the started child or frees the slot.
export async function reserveChildCapacity(ctx: HostContext, parentID: string, agent: string): Promise<(childID?: string) => void> {
  const parent = parentState(ctx, parentID)
  await prune(ctx, parent)
  check(parent, agent)
  const reservation = Symbol(agent)
  parent.running.set(reservation, agent)
  return (childID) => {
    if (parent.running.delete(reservation) && childID) parent.children.set(childID, { agent })
  }
}

interface ToolResult {
  metadata?: { sessionID?: unknown }
  content?: unknown
}

export function childSessionID(result: unknown): string | undefined {
  const { metadata, content } = (result ?? {}) as ToolResult
  const id = metadata?.sessionID
  if (typeof id === 'string' && id) return id
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part: { text?: unknown } | null) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
        : ''
  return /sessionID:\s*([A-Za-z0-9_-]+)/.exec(text)?.[1]
}

const inputRecord = (input: unknown): Record<string, unknown> => (isRecord(input) ? input : {})

export async function registerFactoryLimits(ctx: HostContext): Promise<void> {
  if (!ctx.tool?.hook) return
  await ctx.tool.hook('execute.before', async (event) => {
    if (event.tool !== 'subagent' || !limitedAgents.has(event.agent)) return
    const input = inputRecord(event.input)
    const agent = typeof input.agent === 'string' ? input.agent : 'unknown'
    const parent = parentState(ctx, event.sessionID)
    await prune(ctx, parent)
    // Continuing a child that is already counted does not add a session.
    if (typeof input.sessionID === 'string') {
      const tracked = parent.children.get(input.sessionID)
      if (tracked) {
        const pending = tracked.pending ?? new Set<string>()
        pending.add(event.id)
        parent.children.set(input.sessionID, { agent: tracked.agent, pending })
        return
      }
    }
    check(parent, agent)
    parent.running.set(event.id, agent)
  })
  await ctx.tool.hook('execute.after', (event) => {
    if (event.tool !== 'subagent' || !limitedAgents.has(event.agent)) return
    const parent = parentsFor(ctx).get(event.sessionID)
    if (!parent) return
    for (const child of parent.children.values()) {
      if (child.pending?.delete(event.id)) return
    }
    const agent = parent.running.get(event.id)
    if (agent === undefined || !parent.running.delete(event.id)) return
    if (event.status !== 'completed') return
    const childID = childSessionID(event.result)
    if (childID) parent.children.set(childID, { agent })
  })
}
