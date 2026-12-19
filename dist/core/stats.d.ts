import type { Approval, FactoryEvent, RunRecord } from './types.ts';
export type StatsBy = 'phase' | 'day';
export interface StatsInput {
    runs: readonly RunRecord[];
    events: readonly FactoryEvent[];
    approvals: readonly Approval[];
}
export interface StatsOptions {
    /** Start of the range (inclusive). */
    since: Date;
    /** End of the range (inclusive); defaults to now. */
    until?: Date;
    by?: StatsBy;
    now?: Date;
}
/** A run counts once: interrupted and transient win over the result, which only splits the rest. */
export interface RunCounts {
    total: number;
    /** The agent reported an outcome (`moved`, or `pending-approval`). */
    passed: number;
    /** No outcome, and the run timed out or exited with an error. */
    failed: number;
    /** No outcome, and the agent ended cleanly without reporting. */
    noOutcome: number;
    /** No outcome for a passing reason (a locked database, the network, a provider limit). */
    transient: number;
    /** The Factory process running it ended before the run did. */
    interrupted: number;
}
export interface Percentiles {
    count: number;
    /** Seconds. Null when there is nothing to measure. */
    p50: number | null;
    p90: number | null;
}
export interface StatsGroup {
    /** The phase name, a UTC day (`2026-12-19`), or `all`. */
    key: string;
    runs: RunCounts;
    durationSeconds: Percentiles;
    /** USD, priced by OpenCode, summed over runs that recorded usage. */
    cost: number;
    tokens: {
        input: number;
        output: number;
        reasoning: number;
        cacheRead: number;
        cacheWrite: number;
    };
    tools: {
        calls: number;
        errors: number; /** errors / calls, 0 without calls. */
        rate: number;
    };
}
export interface Stats {
    since: string;
    until: string;
    by: StatsBy;
    groups: StatsGroup[];
    total: StatsGroup;
    /** Runs per issue that count as attempts: interrupted and transient runs do not. */
    attempts: {
        issues: number;
        total: number;
        mean: number;
        max: number;
        top: {
            issue: string;
            attempts: number;
        }[];
    };
    /** Review sent back to building. `rate` is sent back over every review decision. */
    rework: {
        count: number;
        reviews: number;
        rate: number;
        issues: string[];
    };
    /** First recorded event to done, for issues that reached done in the range. */
    leadTime: Percentiles;
    /** Time an approval waited for a person: requested to decided, for approvals decided in the range. */
    humanWait: Percentiles & {
        totalSeconds: number;
        pending: number;
    };
    /** Per day, how many issues were in each phase at the end of the day, by their latest recorded move. */
    flow: {
        day: string;
        counts: Record<string, number>;
    }[];
}
/** The longest range `computeStats` reads; an older `since` is clamped to it. */
export declare const MAX_RANGE_DAYS = 366;
/** Nearest-rank percentile of a sorted list, or null when empty. */
export declare function percentile(sorted: readonly number[], p: number): number | null;
/** `7d`, `24h`, `90m`, `2w`, or an ISO date or time. Throws a readable error for anything else. */
export declare function parseSince(value: string | undefined, now?: Date): Date;
export declare function computeStats(input: StatsInput, options: StatsOptions): Stats;
/** Reads the state files and computes the stats. Missing files read as empty. */
export declare function readStats(directory: string, options: StatsOptions): Stats;
/** A plain-text report for the terminal. */
export declare function formatStats(stats: Stats): string;
