/** One way a diff weakens the tests. `snapshot` is informational; the other rules hold a merge like a deleted test. */
export interface TestFinding {
    file: string;
    rule: 'assertions' | 'skip' | 'coverage' | 'snapshot';
    detail: string;
}
export declare const isSnapshotFile: (path: string) => boolean;
export declare const isCoverageConfig: (path: string) => boolean;
/** Files whose diff the test guard reads. */
export declare const isTestGuardFile: (path: string) => boolean;
interface FileDiff {
    file: string;
    deleted: boolean;
    added: string[];
    removed: string[];
}
/** Splits a unified diff into files with their added and removed lines. */
export declare function parseDiff(diff: string): FileDiff[];
/**
 * Reads a unified diff of test files, snapshots, and coverage configs and reports changes that make the tests weaker.
 * `sourceChanged` says whether the same change also touches non-test source; a snapshot change alone is then flagged.
 */
export declare function testGuardFindings(diff: string, { sourceChanged }?: {
    sourceChanged?: boolean;
}): TestFinding[];
export {};
