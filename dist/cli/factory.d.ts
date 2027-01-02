#!/usr/bin/env node
import { type FactoryConfig } from '../core/config.ts';
import { type Board } from '../core/daemon.ts';
import { type RunHealth } from '../core/monitor.ts';
type Env = NodeJS.ProcessEnv;
export declare function printBoard(board: Board, running: RunHealth[], config: Pick<FactoryConfig, 'maxAttempts' | 'phaseLimits'>, managed: ReadonlySet<string>): string;
export declare function main(argv?: string[], env?: Env): Promise<string>;
export declare function runCli(): void;
export {};
