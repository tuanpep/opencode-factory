import type { LinearConfig } from './linear.ts';
import type { RunEnvPolicy } from './run-env.ts';
import { type LimitsConfig } from './limits.ts';
import { type SandboxConfig } from './sandbox.ts';
import { type WorkingPhase } from './types.ts';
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
type PhaseLimits = {
    maxAttempts: number;
    phaseTimeoutSeconds: number;
};
export interface FactoryConfig extends PhaseLimits {
    path: string;
    test: string[] | undefined;
    setup?: string[] | undefined;
    timeoutSeconds: number;
    env: string[];
    runner: Runner | undefined;
    concurrency: number;
    phaseLimits?: Partial<Record<WorkingPhase, Partial<PhaseLimits>>> | undefined;
    /** The OpenCode model each phase runs on, as `provider/model` or `provider/model#variant`. A phase without one uses the person's OpenCode setting. */
    models?: Partial<Record<WorkingPhase, string>> | undefined;
    /**
     * `risky`: under autoApprove, `factory auto` lands a small child without an independent review when no guard, claim
     * or test check objects to its diff. Absent means every child is reviewed.
     */
    review?: 'risky' | undefined;
    /** What a phase run inherits from Factory's environment: `scrub` drops credentials, `allowlist` keeps only a base set. `runner.env` names always pass. */
    runEnv: RunEnvPolicy;
    /** The check `factory auto` runs on an epic child's own commit before it starts a review. Absent means none. */
    verify?: string[] | undefined;
    /** The check `factory auto` runs on each merged result before it moves the epic branch. */
    integrate?: string[] | undefined;
    /** Tests outside the repository that the building agent never sees; run after `integrate` on each merged result. */
    holdout?: {
        command: string[];
        path: string;
    } | undefined;
    /** Epic children building at once under `factory auto`, each in its own worktree. */
    autoConcurrency: number;
    /**
     * Agents at once on this machine, across every Factory process (`factory run`, the daemon, each `factory auto`).
     * FACTORY_MAX_RUNS overrides it on one machine.
     */
    maxRuns: number;
    /** Failed merges (conflict or failed check) before a child waits for a person. */
    maxMergeAttempts: number;
    maxReviewRounds: number;
    /** Globs a child may change only with a person's approval before it merges. */
    guardedPaths: string[];
    /**
     * Globs that always wait for a person, even under autoApprove, and that ship never pushes without a recorded release.
     * The defaults plus the project's own entries, less any default removed with "!<pattern>".
     */
    hardGuardedPaths: string[];
    /** Minutes without new log output before the Console flags a run as stuck. */
    stuckMinutes: number;
    /**
     * Full auto: `factory auto` starts an epic and decides every approval itself (plan, late children, done and
     * cancel outcomes, guarded or out-of-claim changes, replans). The integrate check still gates every merge.
     */
    autoApprove: boolean;
    qualification: 'off' | 'shadow' | 'enforce';
    /** Continue the builder's own session when an epic child comes back from review, a failed check or a merge. */
    resumeBuilder?: true;
    /** Let a headless reviewer run bounded probes in a throwaway copy. Absent means off. */
    reviewChecks?: true;
    /** Opt in to a separate, non-gating review of an automated candidate. Absent means off. */
    shadowReview?: true;
    /** The OS boundary for phase runs: `none`, or `bwrap` on Linux and WSL2. */
    sandbox: SandboxConfig;
    /** Memory, CPU, and process caps for each run (of-gci.4). Absent entries are not limited. */
    limits: LimitsConfig;
    /** Ship a finished epic: push its branch, open a pull request, and optionally turn on auto-merge. Off when absent. */
    ship?: ShipConfig | undefined;
    /** Plan in this Linear project instead of Beads. */
    linear?: LinearConfig | undefined;
}
export declare function resolvePhaseLimit<K extends keyof PhaseLimits>(config: Pick<FactoryConfig, K | 'phaseLimits'>, phase: WorkingPhase | undefined, key: K): PhaseLimits[K];
export type MergeMethod = 'squash' | 'merge' | 'rebase';
export interface ShipConfig {
    /** `ready` opens a pull request ready for review; `draft` opens a draft, which cannot auto-merge. */
    pr: 'ready' | 'draft';
    /** The merge method GitHub uses once the base branch's requirements pass; `false` leaves the merge to a person. */
    autoMerge: MergeMethod | false;
    /** The Git remote Factory pushes the epic branch to. */
    remote: string;
    /** Delete the epic branch, here and on the remote, once the pull request merges. */
    deleteBranch: boolean;
    /** Turn on auto-merge only when the base branch requires status checks; without them GitHub merges at once. */
    requireChecks: boolean;
    /** Minutes `factory auto` keeps watching an open pull request before it stops; run it again to keep watching. */
    watchMinutes: number;
    /** Full auto: fix rounds for a failing check or a conflict on the pull request before it waits for a person. 0 turns them off. */
    fixAttempts: number;
}
export declare const DEFAULT_GUARDED_PATHS: string[];
export declare const DEFAULT_HARD_GUARDED_PATHS: string[];
/** The default hard guards plus the project's entries, less every default named as "!<pattern>". */
export declare function resolveHardGuardedPaths(entries: readonly string[]): string[];
export declare function parseRunner(value: unknown, path?: string): Runner | undefined;
export declare function parseShip(value: unknown, path?: string): ShipConfig | undefined;
/** `"none"`, `"bwrap"`, `{ "mode": "bwrap", "required": true }`, or `{ "mode": "container", "image": "...", "engine": "podman", "network": "none" }`. Absent means `none`. */
export declare function parseSandbox(value: unknown, path?: string): SandboxConfig;
/** `{ "memoryMB": 4096, "cpus": 2, "pids": 512, "required": false }`. Every number is positive; absent means no limit. */
export declare function parseLimits(value: unknown, path?: string): LimitsConfig;
export interface ParseConfigOptions {
    path?: string;
    requireTest?: boolean;
}
export declare function parseFactoryConfig(text: string, { path, requireTest }?: ParseConfigOptions): FactoryConfig;
export declare function readCommittedFile(directory: string, path: string): string | undefined;
/**
 * A warning when the working tree's config differs from the committed copy, which is the only one Factory reads.
 * Undefined when they match or the directory is not a Git checkout.
 */
export declare function uncommittedConfigNote(directory: string): string | undefined;
/** `text` with the uncommitted-config warning appended when there is one. */
export declare function withConfigNote(directory: string, text: string): string;
export declare function readFactoryConfig(directory: string, { requireTest }?: {
    requireTest?: boolean;
}): FactoryConfig;
export {};
