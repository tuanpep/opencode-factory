import type { HostContext } from './opencode/host.ts';
export type { HostContext } from './opencode/host.ts';
declare const plugin: {
    id: string;
    setup(ctx: HostContext): Promise<void>;
};
export default plugin;
