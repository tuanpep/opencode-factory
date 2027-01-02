export type Phase = 'intake' | 'triage' | 'planning' | 'building' | 'review' | 'done' | 'canceled';
export type WorkingPhase = 'triage' | 'planning' | 'building' | 'review';
export type PhaseKind = 'resting' | 'working' | 'terminal';
/** The tool that alone may report an outcome. */
export type ExitTool = 'submit_plan' | 'factory_record_review_verdict';
export type ReportTool = 'factory_report_outcome' | ExitTool;
export interface Transition {
    label: string;
    to: Phase;
    approve?: boolean;
    exit?: ExitTool;
}
export interface PhaseSpec {
    name: string;
    kind: PhaseKind;
    outcomes: Record<string, Transition>;
}
export type RatingName = 'severity' | 'effort' | 'impact';
export interface Rating {
    name: RatingName;
    value: string;
}
/** One checked outcome report, ready to move an issue. */
export interface Report extends Transition {
    issue: string;
    phase: Phase;
    outcome: string;
    reason: string;
    summary: string;
    artifact?: string | undefined;
    ratings: Rating[];
    source: ReportTool;
}
export interface Actor {
    session?: string;
    agent?: string;
    approvedBy?: string;
}
export type ApprovalChannel = 'terminal' | 'console' | 'auto';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'failed';
export interface Approval {
    id: string;
    status: ApprovalStatus;
    requestedAt: string;
    actor: Actor;
    extra: Record<string, unknown>;
    report: Report;
    decidedAt?: string;
    decidedBy?: string;
    /** Where the decision came from: a person's terminal, a person in the console, or Factory's own automation. */
    channel?: ApprovalChannel;
    note?: string;
}
/** Historical context only. In particular, `phase` and `outcome` here describe the attempted report, not a move. */
export type EventExplanation = {
    rule: 'qualification';
    mode: 'shadow' | 'enforce';
    phase: 'building';
    outcome: 'review';
    decision: 'advisory' | 'blocked' | 'passed';
    evidence: {
        kind: 'bug-proof-receipts';
        repro: string;
        fix: string;
    };
} | {
    rule: 'review-rework';
    phase: 'review';
    outcome: 'request-changes';
    decision: 'rework';
    evidence: {
        kind: 'event-field';
        field: 'blocking';
    };
} | {
    rule: 'approval-required';
    phase: Phase;
    outcome: string;
    decision: 'pending' | 'rejected' | 'apply-failed';
    evidence: {
        kind: 'approval';
        id: string;
    };
} | {
    rule: 'approval-required';
    phase: Phase;
    outcome: string;
    decision: 'not-granted';
    evidence: {
        kind: 'approval-prompt';
        resource: string;
    };
};
/** One line of events.jsonl. Station events use `ts`; board events use `at`. */
export interface FactoryEvent {
    at?: string;
    ts?: string;
    issue: string;
    session?: string;
    agent?: string;
    source?: string;
    station?: string;
    phase?: string;
    outcome?: string;
    to?: string;
    reason?: string;
    status?: string;
    approval?: string;
    explanation?: EventExplanation;
    [key: string]: unknown;
}
/** `tampered`: Factory's own state changed during the run by something other than Factory's writers; the outcome is ignored. */
export type RunResult = 'moved' | 'pending-approval' | 'no-outcome' | 'tampered';
export interface RunRecord {
    id: string;
    issue: string;
    phase: string;
    runner: string;
    startedAt: string;
    endedAt: string;
    exit: number | null;
    timedOut: boolean;
    error?: string;
    result: RunResult;
    /** Ref inspection stopped an advisory session before primary execution. */
    advisoryHold?: boolean;
    outcome?: string;
    to?: string;
    log: string;
    /** The OpenCode session the run used (session runner only). Open it with `opencode --session <id>`. */
    session?: string;
    /** The checkout and configured model of a building run, kept under `resumeBuilder` to match a later resume. */
    workdir?: string;
    model?: string;
    /** This run continued an earlier building run's session (`resumeBuilder`). */
    resumed?: true;
    /** What the session runner saw: model steps, tool calls, and cost in USD as OpenCode priced it. */
    usage?: RunUsage;
    /**
     * A no-outcome run that failed for a passing reason (a locked database, the network, a provider limit) or was cut
     * off when the process running it ended. It is retried with backoff and counts as an attempt only past an allowance.
     */
    transient?: boolean;
    /** The primary exited on a signal without an outcome or timeout, or Factory recovered it after the owner died. */
    interrupted?: boolean;
    /** The OS boundary the runner ran under. `none` is also recorded when `bwrap` or `container` was asked for and could not start. */
    sandbox?: 'bwrap' | 'container' | 'none';
    /** Why a run asked to be sandboxed ran without one. */
    sandboxNote?: string;
}
export interface RunUsage {
    steps: number;
    tools: number;
    toolErrors: number;
    cost?: number;
    tokens?: {
        input: number;
        output: number;
        reasoning: number;
        cacheRead: number;
        cacheWrite: number;
    };
}
/** The fields of a Beads issue Factory reads. Beads may return more. */
export interface BeadsIssue {
    id: string;
    title?: string;
    status?: string;
    labels?: string[];
    description?: string;
    assignee?: string;
    [key: string]: unknown;
}
export type MaybePromise<T> = T | Promise<T>;
export interface BeadsClient {
    show(directory: string, key: string): MaybePromise<BeadsIssue>;
    isReady(directory: string, key: string): MaybePromise<boolean>;
    claim(directory: string, key: string, sessionID: string): MaybePromise<void>;
    addLabel(directory: string, key: string, label: string): MaybePromise<void>;
    removeLabel(directory: string, key: string, label: string): MaybePromise<void>;
    close(directory: string, key: string, reason: string): MaybePromise<void>;
}
export type Clock = () => Date;
export type AppendEvent = (directory: string, event: FactoryEvent) => void;
/** True for a plain JSON object: not null, not an array. */
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/** The message of a caught value, whatever was thrown. */
export declare function errorMessage(error: unknown): string;
/** The `code` of a Node system error, if any. */
export declare function errorCode(error: unknown): string | undefined;
