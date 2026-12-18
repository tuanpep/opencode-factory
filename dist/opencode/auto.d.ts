import { spawnAutoDetached, type AutoDeps } from '../core/auto.ts';
import type { HostContext, ToolContext } from './host.ts';
export interface AutoToolOverrides {
    env?: NodeJS.ProcessEnv;
    deps?: AutoDeps;
    spawn?: typeof spawnAutoDetached;
}
export declare function factoryAuto(ctx: HostContext, { sessionID, input, context, overrides }: {
    sessionID: string;
    input: Record<string, unknown>;
    context: ToolContext | undefined;
    overrides?: AutoToolOverrides;
}): Promise<string>;
export declare function registerFactoryAuto(ctx: HostContext, overrides?: AutoToolOverrides): Promise<void>;
