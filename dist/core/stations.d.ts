import { z } from 'zod';
import { type FactoryConfig } from './config.ts';
import { type AppendEvent, type BeadsClient } from './types.ts';
export declare const testPathPattern: RegExp;
export declare function commandEnv(names: string[], source?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export interface CommandResult {
    exit: number | null;
    signal: NodeJS.Signals | null;
    timedOut: boolean;
    error?: string;
    output: string;
}
export interface CommandOptions {
    cwd: string;
    env: NodeJS.ProcessEnv;
    timeoutSeconds: number;
    signal?: AbortSignal | undefined;
}
export declare function runCommand(command: string[], options: CommandOptions): Promise<CommandResult>;
export declare const fill: (command: string[], test: string) => string[];
declare const ReproReceipt: z.ZodObject<{
    kind: z.ZodLiteral<"factory-repro-v1">;
    issue: z.ZodString;
    base: z.ZodString;
    test: z.ZodString;
    testHash: z.ZodString;
    command: z.ZodArray<z.ZodString>;
    setup: z.ZodOptional<z.ZodObject<{
        command: z.ZodArray<z.ZodString>;
        exit: z.ZodNullable<z.ZodNumber>;
        timedOut: z.ZodBoolean;
    }, z.core.$strip>>;
    expect: z.ZodOptional<z.ZodString>;
    exit: z.ZodNullable<z.ZodNumber>;
    timedOut: z.ZodBoolean;
    output: z.ZodString;
    verdict: z.ZodEnum<{
        failing: "failing";
        "fails-differently": "fails-differently";
        inconclusive: "inconclusive";
        "passes-on-base": "passes-on-base";
        "setup-failed": "setup-failed";
    }>;
}, z.core.$strip>;
export type ReproReceipt = z.infer<typeof ReproReceipt>;
export type ReproVerdict = ReproReceipt['verdict'];
export type FixVerdict = 'fixed' | 'still-failing' | 'inconclusive' | 'unproven';
export type ReproofOutcome = 'failed' | 'passed' | 'error';
export type Reproof = {
    withoutFix: ReproofOutcome;
    withFix: ReproofOutcome;
    signatureMatched: boolean | null;
    at: string;
} | {
    skipped: string;
};
export interface StationOverrides {
    beads?: Partial<Pick<BeadsClient, 'show'>>;
    readConfig?: (directory: string) => FactoryConfig;
    appendEvent?: AppendEvent;
    /** The process environment; a headless phase run (FACTORY_RUN) may act only on its own issue. */
    env?: NodeJS.ProcessEnv;
}
export interface StationRun {
    session?: string;
    input: unknown;
    signal?: AbortSignal | undefined;
    overrides?: StationOverrides;
}
export declare function runRepro(directory: string, { session, input, signal, overrides }: StationRun): Promise<string>;
/** Check the station's evidence at handoff, not the builder's description of it. */
export declare function qualifyBugProof(directory: string, issue: string, config: FactoryConfig): "needsRework" | "qualified" | "unverified";
export declare function overlayPath(directory: string, name: string): string;
export declare function runFix(directory: string, { session, input, signal, overrides }: StationRun): Promise<string>;
export {};
