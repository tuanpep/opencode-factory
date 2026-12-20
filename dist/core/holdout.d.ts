export interface HoldoutConfig {
    command: string[];
    /** As written in factory.json, resolved against the checkout's toplevel. */
    path: string;
}
export interface ResolvedHoldout {
    /** The command with `{holdout}` replaced by the absolute path. */
    command: string[];
    path: string;
    /** Set for the holdout process only, never for a phase run. */
    env: {
        FACTORY_HOLDOUT: string;
    };
}
/** True when `inner` is `outer` or sits under it. */
export declare const insidePath: (inner: string, outer: string) => boolean;
/** The absolute holdout path, or throws when it sits inside the repository or the worktree root (or contains them). */
export declare function resolveHoldoutPath(holdout: HoldoutConfig, toplevel: string): string;
export declare function resolveHoldout(holdout: HoldoutConfig, toplevel: string): ResolvedHoldout;
/** How many failing checks the output names; at least 1. Names are never kept. */
export declare function holdoutFailureCount(output: string): number;
/** What a review or fix child may read about a failure: the count and nothing from the holdout. */
export declare const holdoutFinding: (count: number) => string;
/** The last 20 lines of output, for the auto log only. */
export declare const holdoutLogTail: (output: string) => string;
/**
 * The reason a phase must not start: the workdir sits inside the holdout, or a tracked symlink in it resolves there.
 * Only tracked symlinks are checked; an absolute path typed into the agent's shell is not stopped here.
 */
export declare function holdoutReach(holdout: HoldoutConfig, toplevel: string, workdir: string): string | undefined;
