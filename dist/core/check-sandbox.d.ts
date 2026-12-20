import type { FactoryConfig } from './config.ts';
import { type BwrapProbe } from './sandbox.ts';
import type { CommandOptions, CommandResult } from './stations.ts';
type Run = (command: string[], options: CommandOptions) => Promise<CommandResult>;
export interface CheckSandboxOptions {
    /** Tests replace the bwrap probe. */
    probe?: () => BwrapProbe;
    /** Where the fallback warning goes. Default: nowhere. */
    warn?: (message: string) => void;
    /** The environment used to find the home, the approver directory, and PATH. */
    env?: NodeJS.ProcessEnv;
}
/** The command-line for `cwd`: the bwrap argv, or why it cannot be built. */
export declare function checkArgv(command: readonly string[], cwd: string, config: FactoryConfig, env: NodeJS.ProcessEnv, hostEnv?: NodeJS.ProcessEnv): string[] | undefined;
/**
 * `run`, with `test`, `integrate`, and `holdout` under bwrap when `config.sandbox` asks for it and `checks` is on.
 * The holdout command is the one whose environment has `FACTORY_HOLDOUT`; `setup` is the configured setup argv.
 * Without a working bwrap it falls back to `run` with one warning, or refuses when `sandbox.required`.
 */
export declare function sandboxedRun(run: Run, config: FactoryConfig, { probe, warn, env: hostEnv }?: CheckSandboxOptions): Run;
export {};
