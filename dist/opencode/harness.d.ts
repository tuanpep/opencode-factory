import type { HostContext } from './host.ts';
export interface HarnessOverrides {
    env?: NodeJS.ProcessEnv;
}
/**
 * One line telling the factory agent which library domains hold entries, so an empty library costs no tool calls.
 * Undefined when the library cannot be read; the agent then calls factory_library_read as usual.
 */
export declare function libraryNote(ctx: HostContext, sessionID: string | undefined): Promise<string | undefined>;
export declare function registerFactoryHarness(ctx: HostContext, overrides?: HarnessOverrides): Promise<void>;
