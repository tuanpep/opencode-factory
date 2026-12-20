import { type Runtime } from './epic-state.ts';
export interface TickResult {
    finished: boolean;
    waiting: boolean;
    started: string[];
}
export declare function autoTick(rt: Runtime): Promise<TickResult>;
