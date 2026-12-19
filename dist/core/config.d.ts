export declare const CONFIG_PATHS: readonly ['factory.json', '.opencode/factory.json'];
export declare const CONFIG_PATH: "factory.json";
export interface RunnerSpec {
    command: string[];
    stdin?: boolean;
    env?: string[];
    /** `opencode`: the run is an OpenCode session that ends the phase with the plugin's tools and streams JSON events. */
    host?: 'opencode';
}
export declare const RUNNER_PRESETS: Record<string, RunnerSpec>;
export interface Runner {
    name: string;
    command: string[];
    stdin: boolean;
    env: string[];
    /** `opencode` for the session runner; `cli` for any other command, which ends the phase with `factory` commands. */
    host: 'opencode' | 'cli';
}
export interface FactoryConfig {
    path: string;
    test: string[] | undefined;
    setup?: string[] | undefined;
    timeoutSeconds: number;
    env: string[];
    runner: Runner | undefined;
    concurrency: number;
    maxAttempts: number;
    phaseTimeoutSeconds: number;
    /** The check `factory auto` runs on each merged result before it moves the epic branch. */
    integrate?: string[] | undefined;
    /** Epic children building at once under `factory auto`, each in its own worktree. */
    autoConcurrency: number;
    /** Failed merges (conflict or failed check) before a child waits for a person. */
    maxMergeAttempts: number;
    /** Globs a child may change only with a person's approval before it merges. */
    guardedPaths: string[];
    /** Minutes without new log output before the web board flags a run as stuck. */
    stuckMinutes: number;
    /**
     * Full auto: `factory auto` starts an epic and decides every approval itself (plan, late children, done and
     * cancel outcomes, guarded or out-of-claim changes, replans). The integrate check still gates every merge.
     */
    autoApprove: boolean;
}
export declare const DEFAULT_GUARDED_PATHS: string[];
export declare function parseRunner(value: unknown, path?: string): Runner | undefined;
export interface ParseConfigOptions {
    path?: string;
    requireTest?: boolean;
}
export declare function parseFactoryConfig(text: string, { path, requireTest }?: ParseConfigOptions): FactoryConfig;
export declare function readCommittedFile(directory: string, path: string): string | undefined;
export declare function readFactoryConfig(directory: string, { requireTest }?: {
    requireTest?: boolean;
}): FactoryConfig;
