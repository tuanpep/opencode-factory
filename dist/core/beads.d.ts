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
/** The oldest `bd` this package is tested against: Factory's close on `done` follows 1.3's close-by-assignee rule. */
export declare const MIN_BEADS_VERSION = "1.3.0";
/** A warning when `bd --version` output names an untested or missing Beads version, else undefined. */
export declare function beadsVersionWarning(output: string | undefined): string | undefined;
/** Runs `bd --version` and returns its output, or undefined when bd is missing or fails. */
export declare function readBeadsVersion(directory: string): string | undefined;
interface BeadsFailure {
    error?: (Error & {
        code?: unknown;
        killed?: boolean;
        signal?: unknown;
    }) | null | undefined;
    status?: number | null;
    signal?: unknown;
    stderr?: string | Buffer;
}
/** Why a `bd` call failed, in one line: a timeout, a missing program, or the first lines of its stderr. */
export declare function beadsFailureCause(args: string[], { error, status, signal, stderr }: BeadsFailure, timeoutMs?: number): string;
export declare function runBeads(directory: string, args: string[]): unknown;
export declare function runBeadsRead(directory: string, args: string[]): Promise<unknown>;
/** `show` without blocking the event loop. */
export declare function readBeadsIssueAsync(directory: string, key: string): Promise<BeadsIssue>;
/**
 * Many issues in as few `bd list --id` calls as possible, without blocking the event loop. Beads' embedded store
 * answers one process at a time, so a call per board card queues them all, and `bd show` loads dependencies and
 * comments (about a third of a second an issue) where `list` returns id, title, status, and labels at once.
 * An unknown ID is left out of the map.
 */
export declare function readBeadsIssuesAsync(directory: string, keys: string[]): Promise<Map<string, BeadsIssue>>;
/** Every issue, closed ones included, in one read without blocking the event loop. */
export declare function listBeadsIssuesAsync(directory: string): Promise<BeadsIssue[]>;
/** An epic's children, closed ones included, without blocking the event loop. */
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
/** The issue's blocking dependencies that are not closed, from a `bd show` read. Parent links and related links do not block. */
export declare function openBlockers(issue: BeadsIssue): string[];
export declare function releaseBeadsClaim(directory: string, key: string, actor: string): void;
/** An epic's children, closed ones included. */
export declare function listBeadsChildren(directory: string, epic: string): BeadsIssue[];
/** The epic's descendants that are open with no open blocker. */
export declare function listReadyChildren(directory: string, epic: string): BeadsIssue[];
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
/** `bd swarm validate`: cycles, orphans, and the waves of parallel work in an epic. */
export declare function validateSwarm(directory: string, epic: string): SwarmPlan;
/** `bd swarm validate` without blocking the event loop: it can take seconds on a busy store. */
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
