/** The approver directory: FACTORY_APPROVER_DIR, else the user config directory's `opencode-factory/approver`. */
export declare function approverDir(env?: NodeJS.ProcessEnv): string;
/** Creates the directory with mode 0700 (best effort on Windows) and returns it. */
export declare function ensureApproverDir(env?: NodeJS.ProcessEnv): string;
/** A reason the directory is unsafe, or undefined when it is fine or does not exist. */
export declare function checkApproverDir(dir: string, { repoToplevel, worktreeRoot }?: {
    repoToplevel?: string;
    worktreeRoot?: string;
}): string | undefined;
/** File names and content hashes under the directory (recursive, sorted). Empty when it does not exist. */
export declare function approverFiles(dir: string): Record<string, string>;
/** One hash over the directory's file names and file hashes, for pinning while serving. */
export declare function approverFingerprint(dir: string): string;
