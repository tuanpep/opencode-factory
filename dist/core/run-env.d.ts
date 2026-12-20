export type RunEnvPolicy = 'scrub' | 'allowlist';
/**
 * The parent environment a phase run gets, and the names left out (never values). A name in `passNames`
 * (`runner.env`) always passes under both policies.
 */
export declare function phaseEnvironment(env: NodeJS.ProcessEnv, policy: RunEnvPolicy, passNames?: readonly string[]): {
    env: NodeJS.ProcessEnv;
    removed: string[];
};
