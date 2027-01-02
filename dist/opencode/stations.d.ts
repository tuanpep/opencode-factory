import { type StationOverrides } from '../core/stations.ts';
import { type HostContext } from './host.ts';
export declare const registerFactoryRepro: (ctx: HostContext, overrides?: StationOverrides) => Promise<void>;
export declare const registerFactoryFix: (ctx: HostContext, overrides?: StationOverrides) => Promise<void>;
export declare function registerFactoryProbe(ctx: HostContext, overrides?: StationOverrides): Promise<void>;
