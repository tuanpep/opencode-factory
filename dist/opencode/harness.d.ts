import type { HostContext } from './host.ts';
export interface HarnessOverrides {
    env?: NodeJS.ProcessEnv;
}
export declare function registerFactoryHarness(ctx: HostContext, overrides?: HarnessOverrides): Promise<void>;
