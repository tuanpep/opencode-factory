// Keeps a long session's request lean by clearing old tool-result payloads once the context grows past a
// threshold. Tool-call records stay in the transcript; only the bulky result is replaced with a short marker.
// This is the tool-result clearing pattern from Anthropic's context engineering guidance. Factory's own state tools
// and the plan submission stay intact, and the most recent tool results stay verbatim, always including every result the model has not seen yet.

export const CLEARED_TOOL_RESULT = '[Old tool result content cleared to save context. Re-run the tool if needed.]'

export interface ContextBudgetOptions {
  /** Estimated prompt tokens above which old tool results are cleared. */
  triggerTokens?: number
  /** Most recent tool results kept verbatim. */
  keepRecentToolResults?: number
  /** Clear only when a batch frees this many tokens, since each batch costs one cache miss. */
  clearAtLeastTokens?: number
  /** Tool names whose results are never cleared. */
  protectedTool?: (name: string) => boolean
}

const DEFAULTS = {
  triggerTokens: 100_000,
  keepRecentToolResults: 3,
  clearAtLeastTokens: 20_000,
} as const

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// Factory phase tools are small and carry board, proof, or approval state. Keep them visible in history.
const isProtectedTool = (name: string) => /^(?:factory[-_]|submit_plan$)/.test(name)

/** In an interactive session, skill instructions, question answers, and child reports also stay. A re-run repeats a child's edits. */
export const isProtectedInInteractive = (name: string) => name === 'skill' || name === 'question' || name === 'subagent' || isProtectedTool(name)

/** Approximate token count from serialized characters; good enough for a threshold heuristic. */
export function estimateTokens(value: unknown): number {
  try {
    const text = JSON.stringify(value)
    return typeof text === 'string' ? Math.ceil(text.length / 4) : 0
  } catch {
    return 0
  }
}

function clearedResult(result: unknown): unknown {
  if (!isRecord(result)) return result
  if (result.type === 'content') return { ...result, value: [{ type: 'text', text: CLEARED_TOOL_RESULT }] }
  if ('value' in result) return { ...result, value: CLEARED_TOOL_RESULT }
  return result
}

/**
 * Clears old `tool-result` payloads in batches: once the request passes the trigger, every old result but the last few
 * goes, and nothing more is cleared until the rest grows back to the trigger. Clearing one result per call would change
 * the middle of the request each time, and the provider would bill everything after it as new input.
 *
 * OpenCode passes the full transcript on every call. So this replays the earlier calls (each assistant message ended
 * one) to reach the same cuts again, which keeps the start of the request identical between calls without any state.
 * Returns what is cleared in this request.
 */
export function clearOldToolResults(
  request: { system?: unknown; messages?: unknown[] },
  options: ContextBudgetOptions = {},
): { cleared: number; freedTokens: number } {
  const messages = request.messages
  if (!Array.isArray(messages)) return { cleared: 0, freedTokens: 0 }
  const triggerTokens = options.triggerTokens ?? DEFAULTS.triggerTokens
  const keepRecent = options.keepRecentToolResults ?? DEFAULTS.keepRecentToolResults
  const clearAtLeast = options.clearAtLeastTokens ?? DEFAULTS.clearAtLeastTokens
  const protectedTool = options.protectedTool ?? isProtectedTool

  let total = estimateTokens(request.system)
  // Results still verbatim that may be cleared, oldest first. `index` counts every result.
  let open: { part: Record<string, unknown>; index: number; saves: number }[] = []
  const cleared: typeof open = []
  let count = 0
  // Results from this one on were new to the model in the call being replayed. One response can ask for many at once.
  let unread: number | undefined
  const call = () => {
    if (total <= triggerTokens) return
    const end = Math.min(unread ?? count, count - keepRecent)
    const batch = open.filter((result) => result.index < end)
    const saves = batch.reduce((sum, result) => sum + result.saves, 0)
    if (!batch.length || saves < clearAtLeast) return
    cleared.push(...batch)
    open = open.filter((result) => result.index >= end)
    total -= saves
  }
  for (const message of messages) {
    if (isRecord(message) && message.role === 'assistant') {
      call()
      unread = count
    }
    total += estimateTokens(message)
    if (!isRecord(message) || message.role !== 'tool' || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (!isRecord(part) || part.type !== 'tool-result') continue
      const index = count++
      if (protectedTool(typeof part.name === 'string' ? part.name : '')) continue
      const saves = estimateTokens(part.result) - estimateTokens(clearedResult(part.result))
      if (saves > 0) open.push({ part, index, saves })
    }
  }
  call()

  for (const { part } of cleared) part.result = clearedResult(part.result)
  return { cleared: cleared.length, freedTokens: cleared.reduce((sum, result) => sum + result.saves, 0) }
}
