import type { RunnerInvocation, spawnRunner } from './runner.ts';
import { type BwrapOptions, type seedStore } from './sandbox.ts';
import { type BeadsIssue } from './types.ts';
export declare function shadowModel(program: string, invocation: RunnerInvocation, primaryAgent: string): Promise<string>;
export declare function selectShadowModel(agents: unknown, primaryAgent: string): string;
export declare function runShadowReview({ invocation, issue, projectDirectory, epic, bwrap, operatorEnv, spawn, model, seed }: {
    invocation: RunnerInvocation;
    issue: BeadsIssue;
    projectDirectory: string;
    epic: string;
    bwrap: BwrapOptions;
    operatorEnv: NodeJS.ProcessEnv;
    spawn: typeof spawnRunner;
    model?: typeof shadowModel;
    seed?: typeof seedStore;
}): Promise<void>;
