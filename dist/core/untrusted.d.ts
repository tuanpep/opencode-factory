export interface Sanitized {
    text: string;
    /** Categories with counts, for example "zero-width characters (2)". Never the removed content. */
    removed: string[];
}
export declare const COLLAPSED_MARKER = "[collapsed content removed by Factory]";
export declare function sanitizeIssueText(input: string): Sanitized;
/** Flag names for text that looks like an attempt to steer the agent. Sanitizes first, so hidden text counts. */
export declare function injectionFlags(text: string): string[];
/** Title and description together, as intake and the scheduler judge them. */
export declare function issueInjectionFlags(issue: {
    title?: unknown;
    description?: unknown;
}): string[];
export declare const INJECTION_LABEL = "injection-suspect";
