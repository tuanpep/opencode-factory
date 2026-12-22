import { type Actor, type AppendEvent, type ApprovalChannel, type BeadsClient, type Clock, type Phase, type PhaseSpec, type RatingName, type Report, type ReportTool } from './types.ts';
export declare const BOARD: Record<Phase, PhaseSpec>;
export declare const PHASES: Phase[];
export declare const OPEN_PHASES: Phase[];
export declare const RATINGS: Record<RatingName, readonly string[]>;
export declare function isPhase(value: unknown): value is Phase;
export declare function isOpenPhase(value: unknown): value is Phase;
export interface CurrentPhase {
    /** The phase name; an unknown `factory:` label yields a name that is not a board phase. */
    phase: string;
    label: string;
}
export declare function currentPhase(labels: unknown): CurrentPhase | undefined;
export declare function phaseOf(labels: unknown): string | undefined;
export declare function phaseOutcomes(phase: string): string[];
export declare function describeBoard(): string;
export declare function parseReport(input: unknown, agent: string | undefined, tool?: ReportTool): Report;
/** Answers an approval prompt: 'approved' or 'pending'; throws when the person refuses. */
export type Approver = (report: Report) => Promise<'approved' | 'pending'>;
/** The ship step for single issues, loaded only when one moves: tests pass fakes for `gh` and `git`. */
export type ShipOptions = import('./single.ts').SingleDeps;
export interface MoveOptions {
    /** Parent checkout for policy; receipts and test commands belong to the run checkout. */
    projectDirectory?: string;
    ship?: ShipOptions | undefined;
    approve?: Approver | undefined;
    beads?: Partial<BeadsClient> | undefined;
    now?: Clock | undefined;
    appendEvent?: AppendEvent | undefined;
    actor?: Actor;
    extra?: Record<string, unknown>;
}
export declare function moveIssue(directory: string, input: Report, options?: MoveOptions): Promise<string>;
export declare const PLAN_SECTIONS: string[];
export type ReadText = (path: string) => string;
export declare function checkPlan(directory: string, plan: unknown, read?: ReadText): void;
export interface Verdict {
    report: Report;
    extra: {
        blocking: string[];
        followUps: string[];
    };
}
export declare function parseVerdict(input: unknown): Verdict;
export interface DecideOptions extends Omit<MoveOptions, 'actor' | 'extra'> {
    by?: string;
    note?: string | undefined;
    /** Audit fields: where the decision came from, what credential proved it (never a secret), and the client address. */
    channel?: ApprovalChannel;
    credential?: string;
    remote?: string;
}
export declare function decideApproval(directory: string, id: string, decision: unknown, { by, note, channel, credential, remote, ...options }?: DecideOptions): Promise<string>;
