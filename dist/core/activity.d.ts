export interface Tokens {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
}
/** `working` by default; the others name why a run is not making progress, or that it ended. */
export type ActivityState = 'working' | 'retrying' | 'blocked' | 'compacting' | 'finished' | 'failed';
export interface RunActivity {
    run: string;
    session?: string;
    updatedAt: string;
    state: ActivityState;
    steps: number;
    tools: number;
    toolErrors: number;
    /** The latest tool call. */
    tool?: {
        name: string;
        status: string;
        detail?: string;
        at: string;
        id?: string;
    };
    /** The latest line the agent wrote. */
    text?: string;
    /** USD, priced by OpenCode. */
    cost?: number;
    tokens?: Tokens;
    retry?: {
        attempt: number;
        message: string;
        next?: string;
    };
    permission?: {
        action: string;
        resources: string[];
        at: string;
    };
    error?: string;
}
export declare const ACTIVITY_FILE: (run: string) => string;
export declare const HOST_ACTIVITY_FILE: (run: string) => string;
export declare function emptyActivity(run: string, now: Date): RunActivity;
/** Reads both token shapes: `{ cache: { read, write } }` (OpenCode V2) and flat `cacheRead`. */
export declare function readTokens(value: unknown): Tokens | undefined;
export declare function addTokens(a: Tokens | undefined, b: Tokens): Tokens;
/**
 * Folds one `opencode run --format json` event into the activity. Returns true when the change matters at once (a
 * new state or an error), so the writer skips its throttle.
 */
export declare function applyRunEvent(activity: RunActivity, event: unknown, now: Date): boolean;
/** Folds one OpenCode V2 bus event (`{ type, data }`) into the host activity. Returns true when the state changed. */
export declare function applyHostEvent(activity: RunActivity, event: unknown, now: Date): boolean;
/** The host event types the plugin subscribes to inside a run. */
export declare const HOST_EVENT_TYPES: readonly ['session.execution.started', 'session.execution.succeeded', 'session.execution.failed', 'session.execution.interrupted', 'session.status', 'session.retry.scheduled', 'session.step.ended', 'session.usage.updated', 'session.compaction.started', 'session.compaction.ended', 'session.compaction.failed', 'permission.asked', 'permission.replied'];
export interface ActivityWriter {
    /** Changes the activity; a change that returns true writes at once instead of waiting out the throttle. */
    update(change: (activity: RunActivity, now: Date) => boolean | void): void;
    /** Writes any change the throttle held back. */
    flush(): void;
    current(): RunActivity;
}
/** Keeps one activity file current, writing at most once per `intervalMs` unless a change is urgent. */
export declare function createActivityWriter(path: string, run: string, { now, intervalMs }?: {
    now?: () => Date;
    intervalMs?: number;
}): ActivityWriter;
export declare function readActivityFile(path: string): RunActivity | undefined;
/**
 * One view of a run from both files. The host knows the state (retries, permission requests) and the session's cost;
 * the runner stream knows tools and text. Either can be missing.
 */
export declare function mergeActivity(runner: RunActivity | undefined, host: RunActivity | undefined): RunActivity | undefined;
/** A short line for a person: the state, then the latest tool or text, then steps and cost. */
export declare function describeActivity(activity: RunActivity, now?: Date): string;
export declare function formatCost(usd: number): string;
