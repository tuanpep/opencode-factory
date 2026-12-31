// Keeps a headless phase run's request lean by clearing old tool-result payloads once the context grows past a
// threshold. Tool-call records stay in the transcript; only the bulky result is replaced with a short marker.
// This is the tool-result clearing pattern from Anthropic's context engineering guidance. Factory's own state tools
// and the plan submission stay intact, and the most recent tool results stay verbatim, always including every result the model has not seen yet.

export const CLEARED_TOOL_RESULT = '[Old tool result content cleared to save context. Re-run the tool if needed.]'

export interface ContextBudgetOptions {
  /** Estimated prompt tokens above which old tool results are cleared. */
  triggerTokens?: number
  /** Most recent tool results kept verbatim. */
  keepRecentToolResults?: number
  /** Do not mutate the transcript when this many tokens would not be freed. */
  clearAtLeastTokens?: number
  /** Tool names whose results are never cleared. */
  protectedTool?: (name: string) => boolean
}

const DEFAULTS = {
  triggerTokens: 100_000,
  keepRecentToolResults: 3,
  clearAtLeastTokens: 5_000,
} as const

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// Factory phase tools are small and carry board, proof, or approval state. Keep them visible in history.
const isProtectedTool = (name: string) => /^(?:factory[-_]|submit_plan$)/.test(name)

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

function isCleared(part: Record<string, unknown>): boolean {
  const result = part.result
  if (!isRecord(result)) return false
  if (result.type === 'content') {
    const value = result.value
    return Array.isArray(value) && value.length === 1 && isRecord(value[0]) && value[0].text === CLEARED_TOOL_RESULT
  }
  return result.value === CLEARED_TOOL_RESULT
}

/**
 * Clears old `tool-result` payloads in the request view when the estimated context exceeds the trigger. Returns
 * what changed. The operation is idempotent: already cleared results stay unchanged and are not counted again.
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
  if (estimateTokens(request.system) + estimateTokens(messages) <= triggerTokens) return { cleared: 0, freedTokens: 0 }

  const results: { part: Record<string, unknown>; name: string }[] = []
  // Results after the last assistant message are new to the model. One response can ask for many at once.
  let seen: number | undefined
  for (const message of messages) {
    if (isRecord(message) && message.role === 'assistant') seen = results.length
    if (!isRecord(message) || message.role !== 'tool' || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (!isRecord(part) || part.type !== 'tool-result') continue
      results.push({ part, name: typeof part.name === 'string' ? part.name : '' })
    }
  }

  const candidates: Record<string, unknown>[] = []
  const old = seen ?? results.length
  let kept = results.length - old
  for (let index = old - 1; index >= 0; index--) {
    const { part, name } = results[index] as { part: Record<string, unknown>; name: string }
    if (isCleared(part)) continue
    if (protectedTool(name)) {
      kept++
      continue
    }
    if (kept < keepRecent) {
      kept++
      continue
    }
    candidates.push(part)
  }

  let freedTokens = 0
  for (const part of candidates) {
    freedTokens += Math.max(0, estimateTokens(part.result) - estimateTokens(clearedResult(part.result)))
  }
  if (candidates.length === 0 || freedTokens < clearAtLeast) return { cleared: 0, freedTokens: 0 }

  for (const part of candidates) part.result = clearedResult(part.result)
  return { cleared: candidates.length, freedTokens }
}
