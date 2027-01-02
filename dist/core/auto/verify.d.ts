import { type FactoryConfig } from '../config.ts';
import { type runCommand } from '../stations.ts';
import { type FactoryEvent } from '../types.ts';
import { type ChildState, type Runtime } from './epic-state.ts';
export declare const verifyFailed: (event: FactoryEvent) => boolean;
/** True when the configured check already passed on exactly what the worktree holds now, or none is configured. */
export declare function verifiedAt(config: Pick<FactoryConfig, 'verify'>, worktree: string, passed: Verified | undefined): boolean;
export declare const isVerified: (rt: Runtime, child: ChildState) => boolean;
export type Verified = NonNullable<ChildState['verified']>;
/** What the check found: a pass, a change to send back to building, or something only a person can fix. */
export type CheckResult = {
    kind: 'passed';
    head: string;
} | {
    kind: 'failed';
    finding: string;
    head?: string;
} | {
    kind: 'hold';
    reason: string;
    retry?: boolean;
};
export interface CheckInput {
    toplevel: string;
    worktree: string;
    branch: string;
    config: FactoryConfig;
    runCommand: typeof runCommand;
    /** The commit message for the work being checked. */
    message: string;
    /** What a person runs once they fixed a hold, as a sentence. */
    release: string;
}
export declare const checkName: (config: Pick<FactoryConfig, 'verify'>) => string;
/** Commits the work and runs `setup` and `verify` on it in its own worktree. The caller holds a run slot. */
export declare function runCheck({ toplevel, worktree, branch, config, runCommand: run, message, release }: CheckInput): Promise<CheckResult>;
/** The event a pass leaves. */
export declare function passedEvent(directory: string, issue: string, config: FactoryConfig, head: string, at: string): Verified;
/** The event a failure leaves. Phase `building`: no reviewer ran, so this is not review rework in the stats. */
export declare function failedEvent(directory: string, issue: string, result: Extract<CheckResult, {
    kind: 'failed';
}>, failures: number, limit: number, at: string): void;
/** The building prompt's section after a failed check. */
export declare const failedCheckSection: (event: FactoryEvent) => string;
/** The review prompt's line about the commit that passed. */
export declare const passedCheckLine: (config: Pick<FactoryConfig, 'verify'>, passed: Verified) => string;
/** Checks a child before its review, and acts on what the check found. */
export declare function verifyChild(rt: Runtime, child: ChildState): Promise<void>;
