import { type BeadsClient, type BeadsIssue, type MaybePromise } from './types.ts';
export declare const issuePattern: RegExp;
/** True for a string that can name a Beads issue. */
export declare function isIssueID(value: unknown): value is string;
/**
 * Removes a dead holder's lock without racing another process doing the same. A plain delete could remove a lock
 * that a third process created after the holder was judged dead, leaving two writers. Instead the lock is renamed
 * away (atomic: only one process wins), and put back if what was moved is no longer the dead holder's.
 */
export declare function takeOverStaleLock(path: string): void;
export declare function withBeadsLock<T>(directory: string, fn: () => T, { timeoutMs }?: {
    timeoutMs?: number;
}): T;
/** The oldest beads_rust (`br`) this package is tested against: releasing a claim needs `update --if-unchanged`. */
export declare const MIN_BEADS_VERSION = "0.7.6";
/** A warning when `br --version` output names an untested or missing beads_rust version, else undefined. */
export declare function beadsVersionWarning(output: string | undefined): string | undefined;
/** Runs `br --version` and returns its output, or undefined when br is missing or fails. */
export declare function readBeadsVersion(directory: string): string | undefined;
interface BeadsFailure {
    error?: (Error & {
        code?: unknown;
        killed?: boolean;
        signal?: unknown;
    }) | null | undefined;
    status?: number | null;
    signal?: unknown;
    stdout?: string | Buffer;
    stderr?: string | Buffer;
}
/** Why a `br` call failed, in one line: a timeout, a missing program, or the first lines of its error. */
export declare function beadsFailureCause(args: string[], { error, status, signal, stdout, stderr }: BeadsFailure, timeoutMs?: number): string;
export declare function runBeads(directory: string, args: string[]): unknown;
export declare function runBeadsRead(directory: string, args: string[]): Promise<unknown>;
/** `show` without blocking the event loop. */
export declare function readBeadsIssueAsync(directory: string, key: string): Promise<BeadsIssue>;
/** Many issues in as few `br list --id` calls as possible. An unknown ID is left out of the map. */
export declare function readBeadsIssuesAsync(directory: string, keys: string[]): Promise<Map<string, BeadsIssue>>;
/** Every issue, closed ones included, each with its parent, without blocking the event loop. */
export declare function listBeadsIssuesAsync(directory: string): Promise<BeadsIssue[]>;
/** An epic's direct children, closed ones included, without blocking the event loop. Their dependencies are bare edges. */
export declare function listBeadsChildrenAsync(directory: string, epic: string): Promise<BeadsIssue[]>;
/** The epic's ready descendants, without blocking the event loop. */
export declare function listReadyChildrenAsync(directory: string, epic: string): Promise<BeadsIssue[]>;
/** Reuses `show` answers for a few seconds; cleared on process restart. Writes are not cached here. */
export declare function cachedBeadsShow(show: BeadsClient['show'], ttlMs?: number, now?: () => number): BeadsClient['show'];
export declare function readBeadsIssue(directory: string, key: string): BeadsIssue;
export declare const boardBeadsShow: (directory: string, key: string) => MaybePromise<BeadsIssue>;
export declare function isBeadsIssueReady(directory: string, key: string): boolean;
export declare function claimBeadsIssue(directory: string, key: string, sessionID: string): void;
export declare function claimBeadsIssueAs(directory: string, key: string, actor: string): void;
/** The issue's blocking dependencies that are not closed, from a `br show` read. Parent links and related links do not block. */
export declare function openBlockers(issue: BeadsIssue): string[];
export declare function releaseBeadsClaim(directory: string, key: string, actor: string): void;
export interface SwarmPlan {
    epic_id: string;
    epic_title?: string;
    swarmable: boolean;
    errors: string[] | null;
    warnings: string[] | null;
    total_issues: number;
    closed_issues: number;
    max_parallelism: number;
    estimated_sessions?: number;
    ready_fronts: {
        wave: number;
        issues: string[];
        titles?: string[];
    }[] | null;
}
/** The waves that can run in parallel, from each open issue's blockers among them, and the issues left in a cycle. */
export declare function dependencyWaves(blockers: Map<string, string[]>): {
    fronts: NonNullable<SwarmPlan['ready_fronts']>;
    cycle: string[];
};
/** The waves of parallel work in an epic, its dependency cycles, and blockers outside it. `br` has no command for this. */
export declare function validateSwarmAsync(directory: string, epic: string): Promise<SwarmPlan>;
export declare function addBeadsLabel(directory: string, key: string, label: string): void;
export declare function removeBeadsLabel(directory: string, key: string, label: string): void;
export declare function closeBeadsIssue(directory: string, key: string, reason: string): void;
export declare function reopenBeadsIssue(directory: string, key: string, reason: string): void;
export interface NewChild {
    parent: string;
    title: string;
    description: string;
    /** 0 (highest) to 4. */
    priority?: number;
}
/** Creates a task under a parent issue and returns its id. */
export declare function createBeadsChild(directory: string, { parent, title, description, priority }: NewChild): string;
export declare const realBeads: BeadsClient;
export {};
