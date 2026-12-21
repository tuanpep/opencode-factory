import { type Approval } from '../types.ts';
import { type ChildState, type AutoState, type Runtime } from './epic-state.ts';
export declare function mergeChild(rt: Runtime, id: string): Promise<void | 'waits'>;
export declare function finish(rt: Runtime, state: AutoState, child: ChildState, approval: Approval | undefined, closed: boolean, at: string, childHead?: string): Promise<void>;
