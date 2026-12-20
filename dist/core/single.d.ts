import { type FactoryConfig, type ShipConfig } from './config.ts';
import { type Gh, type GitNet, type ShipState } from './ship.ts';
import { runCommand } from './stations.ts';
import { type RunSlots } from './slots.ts';
import { type BeadsClient, type BeadsIssue, type Clock } from './types.ts';
import { type SingleState } from './single-state.ts';
export interface SingleDeps {
    config?: FactoryConfig;
    gh?: Gh;
    gitNet?: GitNet;
    runCommand?: typeof runCommand;
    /** The machine's run slots; tests pass their own pool. */
    slots?: RunSlots;
    beads?: Pick<BeadsClient, 'show' | 'close'>;
    now?: Clock;
    log?: (line: string) => void;
}
/** What approving a single issue's plan lets Factory do, in the text the person approves. */
export declare function singleShipPromise(ship: ShipConfig, branch: string, base: string): string;
/** True when the issue is not an epic and not a child an epic run owns: it builds alone. */
export declare function isSingleIssue(directory: string, issue: BeadsIssue): boolean;
/**
 * The plan-approval text for a single issue when the config ships, or undefined. A person approving the plan reads
 * what shipping means before saying yes.
 */
export declare function singlePlanNote(directory: string, issue: BeadsIssue, deps?: SingleDeps): Promise<string | undefined>;
/**
 * Creates the issue's worktree on factory/<issue> off the base branch, or returns the one it has. Called when the
 * plan is approved, and again by the runner for an issue approved before this ran. Undefined when nothing ships.
 */
export declare function prepareSingle(directory: string, issue: BeadsIssue, deps?: SingleDeps): Promise<SingleState | undefined>;
/** The worktree a building or review run uses, creating it when the issue is a single one that ships. */
export declare function singleWorkdirFor(directory: string, issue: BeadsIssue, phase: string, deps?: SingleDeps): Promise<string | undefined>;
export type LandResult = {
    kind: 'none';
} | {
    kind: 'empty';
} | {
    kind: 'shipped';
    ship: ShipState;
    text: string;
};
export declare function singleBody(state: SingleState, config: FactoryConfig, approvedBy: string): string;
/**
 * Review approved a single issue that ships: commit its worktree, run the epic child merge guards, merge the latest
 * base into the branch, push, and open the pull request. Throws, leaving the issue in review, when a guard holds it
 * or a step fails. `none` when the issue does not ship; `empty` when the branch changes nothing.
 */
export declare function landSingle(directory: string, issue: BeadsIssue, approvedBy: string, deps?: SingleDeps): Promise<LandResult>;
/**
 * Called when a person (or autoApprove) approves a review: lands a single issue that ships. Returns undefined when
 * the issue does not ship, so the move is the one that exists today.
 */
export declare function landIfSingle(directory: string, issue: BeadsIssue, approvedBy: string, deps?: SingleDeps): Promise<LandResult | undefined>;
/** A person releases a guard hold: the commit they inspected may ship. The next approval of the review ships it. */
export declare function releaseSingle(directory: string, issue: string, by: string, deps?: SingleDeps): string;
export interface WatchResult {
    issue: string;
    text: string;
    merged?: boolean;
}
/**
 * Reads the pull request of every single issue that shipped and is not done: merged closes the issue and removes the
 * worktree and branch (per `ship.deleteBranch`); a failing check or a conflict waits for a person; a pull request
 * behind its base gets the base merged in and pushed again. Safe to call on every daemon pass and every run.
 */
export declare function watchSingles(directory: string, deps?: SingleDeps, only?: string): Promise<WatchResult[]>;
