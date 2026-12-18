import { join } from 'node:path';
import { isAbsolute, tryGit } from './git.js';
import { appendJsonLine, readJsonLines } from './json.js';
// Factory state lives in the common Git directory, so it never shows up as a change in the checkout, and a run in a
// linked worktree (an epic child) reads and writes the same board as the main checkout.
export function factoryStatePath(directory, name) {
    const output = tryGit(directory, ['rev-parse', '--git-common-dir'], { timeout: 10000 });
    if (output === undefined)
        throw new Error('Factory needs a Git checkout to record its state.');
    const common = output.trim();
    return join(isAbsolute(common) ? common : join(directory, common), 'factory', name);
}
export function appendFactoryEvent(directory, event) {
    appendJsonLine(factoryStatePath(directory, 'events.jsonl'), event);
}
export function readFactoryEvents(directory) {
    return readJsonLines(factoryStatePath(directory, 'events.jsonl'));
}
