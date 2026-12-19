import { type BeadsClient, type BeadsIssue, type MaybePromise } from './types.ts';
export declare const issuePattern: RegExp;
/** True for a string that can name a Beads issue. */
export declare function isIssueID(value: unknown): value is string;
export declare function withBeadsLock<T>(directory: string, fn: () => T, { timeoutMs }?: {
    timeoutMs?: number;
}): T;
/** The oldest `bd` this package is tested against: Factory's close on `done` follows 1.3's close-by-assignee rule. */
export declare const MIN_BEADS_VERSION = "1.3.0";
/** A warning when `bd --version` output names an untested or missing Beads version, else undefined. */
export declare function beadsVersionWarning(output: string | undefined): string | undefined;
/** Runs `bd --version` and returns its output, or undefined when bd is missing or fails. */
export declare function readBeadsVersion(directory: string): string | undefined;
export declare function runBeads(directory: string, args: string[]): unknown;
export declare function runBeadsRead(directory: string, args: string[]): Promise<unknown>;
/** `show` without blocking the event loop. */
export declare function readBeadsIssueAsync(directory: string, key: string): Promise<BeadsIssue>;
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
export declare function addBeadsLabel(directory: string, key: string, label: string): void;
export declare function removeBeadsLabel(directory: string, key: string, label: string): void;
export declare function closeBeadsIssue(directory: string, key: string, reason: string): void;
export declare function reopenBeadsIssue(directory: string, key: string, reason: string): void;
export declare const realBeads: BeadsClient;
