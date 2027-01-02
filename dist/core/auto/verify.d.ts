import { type FactoryEvent } from '../types.ts';
import { type ChildState, type Runtime } from './epic-state.ts';
export declare const verifyFailed: (event: FactoryEvent) => boolean;
/** True when the configured check already passed on exactly what the worktree holds now, or none is configured. */
export declare function isVerified(rt: Runtime, child: ChildState): boolean;
/** Commits the child's work and runs `setup` and `verify` on it in its own worktree. The caller holds a run slot. */
export declare function verifyChild(rt: Runtime, child: ChildState): Promise<void>;
