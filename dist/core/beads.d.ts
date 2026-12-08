import type { BeadsClient, BeadsIssue } from './types.ts';
export declare const issuePattern: RegExp;
/** True for a string that can name a Beads issue. */
export declare function isIssueID(value: unknown): value is string;
export declare function runBeads(directory: string, args: string[]): unknown;
export declare function readBeadsIssue(directory: string, key: string): BeadsIssue;
export declare function isBeadsIssueReady(directory: string, key: string): boolean;
export declare function claimBeadsIssue(directory: string, key: string, sessionID: string): void;
export declare function addBeadsLabel(directory: string, key: string, label: string): void;
export declare function removeBeadsLabel(directory: string, key: string, label: string): void;
export declare function closeBeadsIssue(directory: string, key: string, reason: string): void;
export declare const realBeads: BeadsClient;
