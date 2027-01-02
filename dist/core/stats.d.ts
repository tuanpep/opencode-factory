import { failureCause } from './runner.ts';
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
/** The approval gates a person decides at. */
export declare const GATES: readonly ['intake', 'plan', 'review', 'done', 'cancel'];
export type Gate = (typeof GATES)[number];
export interface GateWait extends Percentiles {
    gate: Gate;
    /** Seconds, summed over the approvals counted. */
    totalSeconds: number;
    /** Only days with a decided approval, oldest first. */
    byDay: ({
        day: string;
    } & Percentiles)[];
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
        rate: number; /** Runs that recorded usage. */
        runs?: number;
    };
}
export interface Stats {
    /** Bug proof checks at handoff, not delivered issues. Blocked is a subset. */
    qualification?: {
        qualified: number;
        needsRework: number;
        unverified: number;
        blocked: number;
    };
    /** The `verify` checks Factory ran before a review. A failure is a review that did not start, not a proven saving. */
    checks?: {
        passed: number;
        failed: number; /** Issues that failed at least once. */
        issues: string[];
    };
    /** Episodes whose first failed primary run ended in range. Not approval wait or human effort. */
    recovery?: {
        byCause: {
            cause: 'integrity' | ReturnType<typeof failureCause>;
            unresolved: number;
            recoverySeconds: Percentiles & {
                totalSeconds: number;
            };
        }[];
        /** Distinct runs with unusable recovery evidence, not a count of unresolved episodes. */
        incompleteRuns: number;
    };
    /** Observed process signals, not production deployment or inferred defect counts. */
    diagnostics?: {
        failures: Record<string, number>;
        pendingAgeSeconds: Percentiles;
        pricedRuns: number;
        spendPerDone: number | null;
    };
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
    /** Wait per approval gate, for approvals decided in the range. Every gate is listed, with count 0 when none was decided. */
    gateWait: GateWait[];
    /** Cost (USD) per day, per phase with a run in the range. Every day of the range is listed. */
    costByDayPhase: {
        day: string;
        cost: Record<string, number>;
    }[];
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
/** The share of model input read from the provider's prompt cache. `input` counts only tokens outside the cache. */
export declare function cachedShare({ input, cacheRead, cacheWrite }: StatsGroup['tokens']): number | null;
/** The gate an approval waited at, from the report it asked about. Null when the report names none. */
export declare function gateOf(approval: Approval): Gate | null;
export declare function computeStats(input: StatsInput, options: StatsOptions): Stats;
/** Reads the state files and computes the stats. Missing files read as empty. */
export declare function readStats(directory: string, options: StatsOptions): Stats;
/** A plain-text report for the terminal. */
export declare function formatStats(stats: Stats): string;
