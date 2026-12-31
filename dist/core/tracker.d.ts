import type { AutoBeads } from './auto/epic-state.ts';
type Tracker = Required<Omit<AutoBeads, 'shipped'>> & Pick<AutoBeads, 'shipped'>;
/** The project's issue tracker: Linear when the committed config names a Linear project, else Beads. */
export declare function trackerFor(directory: string): Tracker;
/** Every call picks the tracker of the checkout it is about. */
export declare const tracker: AutoBeads;
export {};
