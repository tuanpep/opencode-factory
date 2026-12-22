export interface StateSnapshot {
    /** approvals.json and receipts: the file's hash, or absent for a file that did not exist. */
    files: Record<string, string>;
    /** approvals.json bytes, to restore it. Absent when there was none. */
    approvals?: Buffer;
    logs: Record<string, {
        size: number;
        sha: string;
    }>;
    /** The approver directory's file names and hashes (never contents). Any change during a run is tampering. */
    approver?: Record<string, string>;
}
export declare function snapshotFactoryState(directory: string, env?: NodeJS.ProcessEnv): StateSnapshot;
export declare function lastLedgerHashes(directory: string): Map<string, string>;
/**
 * The state files that changed other than through Factory's writers, or an empty list. A write and its ledger line are
 * two steps, so a mismatch is read again briefly before it counts.
 */
export declare function findTampering(directory: string, before: StateSnapshot, { retries, waitMs, env }?: {
    retries?: number;
    waitMs?: number;
    env?: NodeJS.ProcessEnv;
}): Promise<string[]>;
/** Puts approvals.json back as the snapshot had it (or removes what the agent created). */
export declare function restoreApprovals(directory: string, before: StateSnapshot): void;
