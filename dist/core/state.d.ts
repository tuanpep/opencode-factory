import type { FactoryEvent } from './types.ts';
export declare function factoryStatePath(directory: string, name: string): string;
export declare function readJsonLinesCached<T>(path: string): T[];
export declare function appendFactoryEvent(directory: string, event: FactoryEvent): void;
export declare function readFactoryEvents(directory: string): FactoryEvent[];
