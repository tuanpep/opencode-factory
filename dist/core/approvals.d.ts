import type { Actor, Approval, ApprovalChannel, ApprovalStatus, Clock, Report } from './types.ts';
export declare function readApprovals(directory: string): Approval[];
export declare function pendingApprovals(directory: string): Approval[];
export interface ApprovalRequest {
    report: Report;
    actor?: Actor;
    extra?: Record<string, unknown>;
    now?: Clock;
}
export declare function requestApproval(directory: string, { report, actor, extra, now }: ApprovalRequest): string;
export interface Settlement {
    by?: string | undefined;
    note?: string | undefined;
    channel?: ApprovalChannel | undefined;
    now?: Clock;
}
export declare function settleApproval(directory: string, id: string, status: ApprovalStatus, { by, note, channel, now }?: Settlement): Approval;
