export declare const DOMAINS: readonly ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'];
export type Domain = (typeof DOMAINS)[number];
export declare const SCOPES: readonly ['invariant', 'domain'];
export type Scope = (typeof SCOPES)[number];
/** Parallel width: two invariant proposals and two domain proposals, then a selective compose. */
export declare const MAX_K = 2;
declare const COMPONENT_PATHS: readonly ['factory.md', 'WORKFLOW.md', 'code.md', 'review.md', 'factory-triage/SKILL.md', 'factory-plan/SKILL.md', 'factory-build/SKILL.md', 'factory-repro/SKILL.md', 'factory-fix/SKILL.md', 'factory-self-review/SKILL.md', 'factory-review/SKILL.md', 'overlay.md'];
export type ComponentPath = (typeof COMPONENT_PATHS)[number];
export interface Experience {
    cue: string;
    lesson: string;
    evidence: string;
}
export interface ProposalFile {
    path: ComponentPath;
    body: string;
}
interface Keep {
    scope: Scope;
    index: 1 | 2;
}
export interface StagedCompose {
    id: string;
    domain: Domain;
    decision: 'base' | 'adopt';
    keep: Keep[];
    experience?: Experience;
    files: ProposalFile[];
}
export declare function parseDomain(value: unknown): Domain;
export declare function parseScope(value: unknown): Scope;
export declare function parseExperience(value: unknown): Experience;
export declare function libraryEntries(directory: string, domain: Domain): string[];
export declare function readLibraryIndex(directory: string, domainInput: unknown): string;
export declare function proposeHarness(directory: string, input: unknown): string;
export declare function recordProbe(directory: string, input: unknown): string;
/** Check probes and write a pending compose. Nothing is adopted until `applyStaged`. */
export declare function stageCompose(directory: string, input: unknown): StagedCompose;
/** Adopt a staged compose: library entry when the decision is adopt, and source files that already exist. */
export declare function applyStaged(directory: string, idInput: unknown): string;
/** Store a lesson from a verified before/after contrast. Invariant files go through propose, probe, and compose. */
export declare function stageLesson(directory: string, input: unknown): StagedCompose;
export declare function recordReuse(directory: string, input: unknown): string;
export {};
