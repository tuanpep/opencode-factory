import { type AutoDeps } from './auto.ts';
export declare const DEFAULT_OVER9_HOURS = 9;
/** Tries in a row without a newly landed child before an epic that keeps failing is left for the morning. */
export declare const MAX_OVER9_STALLS = 5;
/**
 * done: nothing left for Factory tonight. held: a child waits for a person. blocked: it cannot start (or was stopped).
 * waiting: GitHub has the pull request. retry: a failure that may pass. queued: not reached.
 */
export type Over9Status = 'done' | 'held' | 'blocked' | 'waiting' | 'retry' | 'queued';
export interface Over9Result {
    epic: string;
    status: Over9Status;
    detail: string;
}
export interface Over9Options extends AutoDeps {
    /** The queue, in order. Without it, every open epic with open children (or one already started), by priority. */
    epics?: string[];
    hours?: number;
    intervalSeconds?: number;
    /** Wait between passes while a pull request or a retry is all that is left. */
    pollSeconds?: number;
    signal?: AbortSignal;
}
export interface Over9Plan {
    epics: string[];
    text: string;
}
/** The queue and each epic's plan, and every problem worth knowing before leaving. Starts nothing. */
export declare function planOver9(directory: string, options?: Over9Options): Promise<Over9Plan>;
/** Works through the queue until nothing can move or the deadline passes. Rerunning it resumes from the epics' own state. */
export declare function runOver9(directory: string, options?: Over9Options): Promise<{
    results: Over9Result[];
    report: string;
    text: string;
}>;
