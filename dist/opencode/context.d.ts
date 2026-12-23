export declare const CLEARED_TOOL_RESULT = "[Old tool result content cleared to save context. Re-run the tool if needed.]";
export interface ContextBudgetOptions {
    /** Estimated prompt tokens above which old tool results are cleared. */
    triggerTokens?: number;
    /** Most recent tool results kept verbatim. */
    keepRecentToolResults?: number;
    /** Do not mutate the transcript when this many tokens would not be freed. */
    clearAtLeastTokens?: number;
    /** Tool names whose results are never cleared. */
    protectedTool?: (name: string) => boolean;
}
/** Approximate token count from serialized characters; good enough for a threshold heuristic. */
export declare function estimateTokens(value: unknown): number;
/**
 * Clears old `tool-result` payloads in the request view when the estimated context exceeds the trigger. Returns
 * what changed. The operation is idempotent: already cleared results stay unchanged and are not counted again.
 */
export declare function clearOldToolResults(request: {
    system?: unknown;
    messages?: unknown[];
}, options?: ContextBudgetOptions): {
    cleared: number;
    freedTokens: number;
};
