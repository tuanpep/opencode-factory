export declare const DOMAINS: readonly ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'];
export type Domain = (typeof DOMAINS)[number];
export declare const SCOPES: readonly ['invariant', 'domain'];
export type Scope = (typeof SCOPES)[number];
/** Parallel width: two invariant proposals and two domain proposals, then a selective compose. */
export declare const MAX_K = 2;
/** Recorded reuse outcomes an entry needs before the hurt-at-least-as-often rule suspends it. */
export declare const SUSPEND_MIN_OUTCOMES = 3;
export declare const VERDICTS: readonly ['helped', 'hurt', 'no observed effect', 'confounded'];
export type Verdict = (typeof VERDICTS)[number];
export declare const CONFIDENCES: readonly ['high', 'medium', 'low'];
export type Confidence = (typeof CONFIDENCES)[number];
export declare const OUTCOMES: readonly ['helped', 'hurt', 'no-effect'];
export type Outcome = (typeof OUTCOMES)[number];
declare const COMPONENT_PATHS: readonly ['factory.md', 'WORKFLOW.md', 'code.md', 'review.md', 'factory-triage/SKILL.md', 'factory-plan/SKILL.md', 'factory-build/SKILL.md', 'factory-repro/SKILL.md', 'factory-fix/SKILL.md', 'factory-self-review/SKILL.md', 'factory-review/SKILL.md', 'overlay.md'];
export type ComponentPath = (typeof COMPONENT_PATHS)[number];
export interface Experience {
    cue: string;
    lesson: string;
    evidence: string;
    confidence?: Confidence;
}
/** What one component edit did in execution, with a verdict. */
export interface EditRow {
    component: ComponentPath;
    change: string;
    observed: string;
    verdict: Verdict;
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
    edits?: EditRow[];
    files: ProposalFile[];
}
export declare function parseDomain(value: unknown): Domain;
export declare function parseScope(value: unknown): Scope;
export declare function parseExperience(value: unknown): Experience;
/** Edit rows: one per component, each naming what changed, what the probe showed, and a verdict. */
export declare function parseEdits(value: unknown): EditRow[];
export declare function libraryEntries(directory: string, domain: Domain): string[];
/** The index agents load omits suspended entries. A person listing the library asks for them too. */
export declare function readLibraryIndex(directory: string, domainInput: unknown, options?: {
    includeSuspended?: boolean;
}): string;
/** Domains whose index has at least one entry agents may load. Suspended entries do not count. */
export declare function activeLibraryDomains(directory: string): Domain[];
/** Retire an entry: keep its files under .retired, log why, and drop it from the index. */
export declare function forgetEntry(directory: string, input: unknown, by: string): string;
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
