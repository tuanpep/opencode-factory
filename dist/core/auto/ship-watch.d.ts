import { type FactoryConfig } from '../config.ts';
import { type GitNet, type ShipState } from '../ship.ts';
import { runCommand } from '../stations.ts';
import { type Clock } from '../types.ts';
import { type AutoState, type BaseSync, type Log, type AutoDeps } from './epic-state.ts';
export interface ShipAutoOptions extends AutoDeps {
    intervalSeconds?: number;
    signal?: AbortSignal | undefined;
    /** Keep reading the pull request while auto-merge is on, up to the config's watchMinutes. Default true. */
    watch?: boolean;
}
/** The pull request body: the epic, each child and the commit it landed as, and the check that gated every merge. */
export declare function pullRequestBody(state: AutoState, config: FactoryConfig): string;
/**
 * Ships a finished epic: pushes its branch, opens the pull request, turns on auto-merge when the committed config asks
 * and the gate allows, then watches it while auto-merge is on. When the pull request merges, the epic closes in
 * Beads. Safe to run again: each step picks up where the last one stopped.
 */
export declare function shipAuto(directory: string, epic: string, { intervalSeconds, signal, watch, ...deps }?: ShipAutoOptions): Promise<{
    ship: ShipState | undefined;
    text: string;
    fixing?: boolean;
}>;
interface SyncDeps {
    directory: string;
    toplevel: string;
    state: AutoState;
    config: FactoryConfig;
    git: GitNet;
    runCommand: typeof runCommand;
    now: Clock;
    log: Log;
}
/**
 * Brings the epic branch up to date with the pull request's base before a push: fetch the base, and when the epic
 * branch lacks it, merge it in the integration worktree, run `setup` and `integrate` on the result, and move the epic
 * branch with compare-and-swap. A clean merge that passes ships without an agent; a conflict or a failing check goes
 * to a fix round. Factory never pushes or moves the base itself.
 */
export declare function syncWithBase({ directory, toplevel, state, config, git, runCommand: run, now, log }: SyncDeps): Promise<BaseSync>;
/** The pull request's state before pushing a new commit: what the last read saw no longer describes it. */
export declare function reopened(ship: ShipState | undefined): ShipState | undefined;
export interface ContinueEpicAutoOptions extends AutoDeps {
    intervalSeconds?: number;
    signal?: AbortSignal;
    watch?: boolean;
    log?: (line: string) => void;
}
/** True when the epic build finished but push, pull request, or auto-merge is still in progress. */
export declare function epicShippingPending(state: AutoState | undefined, config: FactoryConfig): boolean;
/**
 * After every child lands, `factory auto` ships when the committed config asks. Rerunning it resumes shipping.
 * Returns a summary when the build is done; undefined when the build loop should run.
 */
export declare function continueEpicAutoAfterBuild(directory: string, epic: string, { intervalSeconds, signal, watch, log, ...deps }?: ContinueEpicAutoOptions): Promise<string | undefined>;
export {};
