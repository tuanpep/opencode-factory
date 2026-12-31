export declare const CLEARED_TOOL_RESULT = "[Old tool result content cleared to save context. Re-run the tool if needed.]";
export interface ContextBudgetOptions {
    /** Estimated prompt tokens above which old tool results are cleared. */
    triggerTokens?: number;
    /** Most recent tool results kept verbatim. */
    keepRecentToolResults?: number;
    /** Clear only when a batch frees this many tokens, since each batch costs one cache miss. */
    clearAtLeastTokens?: number;
    /** Tool names whose results are never cleared. */
    protectedTool?: (name: string) => boolean;
}
/** In an interactive session, skill instructions, question answers, and child reports also stay. A re-run repeats a child's edits. */
export declare const isProtectedInInteractive: (name: string) => boolean;
/** Approximate token count from serialized characters; good enough for a threshold heuristic. */
export declare function estimateTokens(value: unknown): number;
/**
 * Clears old `tool-result` payloads in batches: once the request passes the trigger, every old result but the last few
 * goes, and nothing more is cleared until the rest grows back to the trigger. Clearing one result per call would change
 * the middle of the request each time, and the provider would bill everything after it as new input.
 *
 * OpenCode passes the full transcript on every call. So this replays the earlier calls (each assistant message ended
 * one) to reach the same cuts again, which keeps the start of the request identical between calls without any state.
 * Returns what is cleared in this request.
 */
export declare function clearOldToolResults(request: {
    system?: unknown;
    messages?: unknown[];
}, options?: ContextBudgetOptions): {
    cleared: number;
    freedTokens: number;
};
