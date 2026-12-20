import { type AppendEvent, type BeadsClient, type BeadsIssue } from './types.ts';
export declare function parseFactoryIntake(text: string): {
    key: string;
};
export interface EvidenceFields {
    revision: string;
    command: string;
    expected: string;
    observed: string;
}
export declare function evidenceFields(description: string): {
    fields: EvidenceFields;
    symptom: string;
};
export interface PacketInput {
    key: string;
    title: string;
    repository: string;
    symptom: string;
    fields: EvidenceFields;
    /** Injection flags found in the issue text; a heading warns the reader when present. */
    flags?: string[];
    /** Categories of hidden content Factory removed (never the content). */
    removed?: string[];
}
export declare function renderFactoryPacket({ key, title, repository, symptom, fields, flags, removed }: PacketInput): string;
export interface Files {
    exists(path: string): boolean;
    write(path: string, contents: string): void;
    remove(path: string): void;
    ensureIgnored(path: string): void;
}
export interface IntakeOverrides {
    git?: (directory: string, args: string[]) => string;
    files?: Files;
    getIssue?: BeadsClient['show'];
    isReady?: BeadsClient['isReady'];
    claim?: BeadsClient['claim'];
    /** Gives the claim back (default: bd update --status open with no assignee, only while Factory still holds it). */
    release?: (directory: string, key: string, actor: string) => void | Promise<void>;
    addLabel?: BeadsClient['addLabel'];
    appendEvent?: AppendEvent;
}
export interface IntakeOptions {
    key: string;
    session: string;
    overrides?: IntakeOverrides;
    startTriage?: ((packet: string) => Promise<string | undefined>) | undefined;
}
export interface IntakeResult {
    key: string;
    packet: string;
    resume: boolean;
    triage: string | undefined;
    message: string;
}
export declare const STATUS_ARGS: string[];
export declare function intakeIssue(directory: string, { key, session, overrides, startTriage }: IntakeOptions): Promise<IntakeResult>;
export declare function isFactoryTriageClaim(issue: BeadsIssue | undefined): boolean;
export declare const realFiles: Files;
