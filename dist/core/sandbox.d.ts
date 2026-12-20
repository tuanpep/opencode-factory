import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
export type SandboxMode = 'none' | 'bwrap';
export interface SandboxConfig {
    mode: SandboxMode;
    /** Refuse to run when the mode cannot start, instead of falling back to `none` with a warning. */
    required: boolean;
    /** `full` is the host network. The proxy and off modes are of-gci.3. */
    network: 'full';
    /** Extra read-only and read-write paths, absolute. */
    readOnly: string[];
    readWrite: string[];
}
export declare const NO_SANDBOX: SandboxConfig;
/** Directories under which nothing is visible unless bound back by name. */
export declare const HIDDEN_DIRECTORIES: string[];
export interface BwrapOptions {
    /** The run's checkout, bound read-write. */
    worktree: string;
    /** The repository's common Git directory. `factory/` is hidden; `hooks`, `config`, and `info` are read-only. */
    gitCommonDir: string;
    /**
     * The checkout's own Git directory: `<common>/worktrees/<name>` for a linked worktree, the common directory itself
     * for the main checkout. Default: the common directory.
     */
    gitDir?: string | undefined;
    /** The branch the run commits on, such as `refs/heads/factory/app-1`. Omit for a detached HEAD. Its ref is the only one the run can move. */
    branch?: string | undefined;
    home: string;
    /** The directory holding the channel socket, bound read-write at the same path. */
    channelDir?: string | undefined;
    /** The per-run OpenCode store, bound over `dataDir`. */
    store?: string | undefined;
    dataDir?: string | undefined;
    configDir?: string | undefined;
    cacheDir?: string | undefined;
    tmp?: string;
    /** Paths the agent must never see. They are hidden, never bound. */
    holdout?: string | undefined;
    approverDir?: string | undefined;
    /** Read-only binds: the OpenCode binary, Node, the Factory package, and `sandbox.readOnly`. */
    readOnly?: readonly string[];
    readWrite?: readonly string[];
    hide?: readonly string[];
    exists?: (path: string) => boolean;
    isDirectory?: (path: string) => boolean;
    /** The names in a directory; tests replace it. */
    list?: (path: string) => string[];
}
/** Creates what the binds above name, so bwrap can bind it: the branch's ref and reflog directories, HEAD's reflog, and `factory/`. */
export declare function prepareRefPaths(gitCommonDir: string, branch: string | undefined): void;
/**
 * The bwrap arguments, without the program name and without the `--` and the runner. Bind order matters: tmpfs
 * first, then read-only binds, then read-write binds, then the paths hidden or made read-only again on top.
 */
export declare function bwrapArgs(options: BwrapOptions): string[];
/** The argv that runs `command` under bwrap with the given arguments. */
export declare function wrapCommand(args: readonly string[], command: readonly string[], program?: string): string[];
export interface ReadOnlyPathsInput {
    env: NodeJS.ProcessEnv;
    home: string;
    execPath?: string;
    packageRoot?: string;
    /** The program the runner starts, to find its real directory. */
    program?: string;
    hide?: readonly string[];
    resolvConf?: string;
}
/**
 * What must be bound back read-only so the runner starts: the directories on PATH that sit under a hidden path
 * (a Bun, Cargo, or nvm directory), the OpenCode binary's real directory, Node, the Factory package, and the real
 * file behind `/etc/resolv.conf` when it points into a hidden directory (WSL2 does).
 */
export declare function sandboxReadOnlyPaths({ env, home, execPath, packageRoot, program, hide, resolvConf }: ReadOnlyPathsInput): string[];
export type BwrapState = 'ready' | 'missing' | 'blocked' | 'unsupported';
export interface BwrapProbe {
    state: BwrapState;
    version?: string;
    /** Why it is not ready: the first line of bwrap's own error, or the platform. */
    detail?: string;
    /** The kernel's user-namespace settings, read when the probe fails. */
    kernel?: string[];
}
export interface ProbeOptions {
    platform?: string;
    spawn?: (command: string, args: string[], options: {
        encoding: 'utf8';
        timeout: number;
    }) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>;
    read?: (path: string) => string | undefined;
}
/** The user-namespace settings that decide whether bwrap can start, with the line to change when one blocks it. */
export declare function userNamespaceSettings(read?: (path: string) => string | undefined): string[];
/** Whether bwrap is installed and can make a namespace here: a real `bwrap --ro-bind / / --dev /dev true`. */
export declare function probeBwrap({ platform, spawn, read }?: ProbeOptions): BwrapProbe;
export interface SandboxDecision {
    mode: SandboxMode;
    /** Why the run is not sandboxed, when `bwrap` was asked for. */
    reason?: string;
    /** Set when `required` and the mode cannot start: the run must not start. */
    refuse?: string;
}
/** What a run does with the configured mode and what the host can do. */
export declare function decideSandbox(config: SandboxConfig, probe: () => BwrapProbe): SandboxDecision;
export interface SeedOptions {
    /** The OpenCode program. */
    program: string;
    /** The environment that finds the user's own store. */
    env: NodeJS.ProcessEnv;
    spawn?: typeof spawnSync;
}
/**
 * Creates the per-run OpenCode store at `store` with the provider credentials in it. OpenCode 2.6 keeps credentials
 * in its SQLite database, not in `auth.json`, so the store is built with `opencode auth export | opencode auth
 * import`, in memory, into a data directory of its own. The secret never reaches a file of ours or the log.
 * Returns a warning when it could not be seeded; the empty store still exists.
 */
export declare function seedStore(store: string, { program, env, spawn }: SeedOptions): string | undefined;
