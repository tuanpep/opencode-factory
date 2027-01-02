import { type NewChild, type SwarmPlan } from './beads.ts';
import { type BeadsIssue } from './types.ts';
export interface LinearConfig {
    /** The project's UUID or the ID at the end of its URL. */
    project: string;
}
export declare const LINEAR_QUERIES: {
    project: string;
    issue: string;
    issues: string;
    states: string;
    update: string;
    create: string;
    comment: string;
};
/** Undoes Linear's Markdown escapes and its links on file names (README.md is a domain to it), which break `Files:` globs. */
export declare const plainLinearText: (text: string) => string;
/** Linear refused a request for its hourly limit. Factory sends nothing more until `retryAfterSeconds` has passed. */
export declare class LinearRateLimit extends Error {
    readonly retryAfterSeconds: number;
    constructor(retryAfterSeconds: number);
}
export interface LinearDeps {
    fetch?: typeof fetch;
    key?: () => string | undefined;
    now?: () => number;
}
export type LinearTracker = ReturnType<typeof createLinear>;
export declare function createLinear({ project }: LinearConfig, deps?: LinearDeps): {
    show(directory: string, id: string): Promise<BeadsIssue>;
    children(directory: string, epic: string): Promise<BeadsIssue[]>;
    ready(directory: string, epic: string): Promise<BeadsIssue[]>;
    swarm(directory: string, epic: string): Promise<SwarmPlan>;
    /** The project's milestones in order, then its issues. Only issues that count as planned work name their milestone. */
    list(directory: string): Promise<BeadsIssue[]>;
    showMany(directory: string, ids: string[]): Promise<Map<string, BeadsIssue>>;
    claimAs(directory: string, id: string, actor: string): Promise<void>;
    addLabel(directory: string, id: string, label: string): Promise<void>;
    removeLabel(directory: string, id: string, label: string): void;
    /** An issue: it landed on the epic branch. An epic: its pull request merged, so everything that landed is Done. */
    close(directory: string, id: string, reason: string): Promise<void>;
    /** True once Linear knows about everything the merged pull request carried, even if the milestone has other open issues. */
    shipped(directory: string, epic: string): boolean;
    reopen(directory: string, id: string): Promise<void>;
    create(directory: string, { parent, title, description, priority }: NewChild): Promise<string>;
    isReady: () => never;
    claim: () => never;
};
