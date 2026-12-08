import { join } from 'node:path';
import { isAbsolute, tryGit } from './git.js';
import { appendJsonLine, readJsonLines } from './json.js';
// Factory state lives in the Git directory, so it never shows up as a change in the checkout.
export function factoryStatePath(directory, name) {
    const output = tryGit(directory, ['rev-parse', '--git-path', `factory/${name}`], { timeout: 10000 });
    if (output === undefined)
        throw new Error('Factory needs a Git checkout to record its state.');
    const path = output.trim();
    return isAbsolute(path) ? path : join(directory, path);
}
export function appendFactoryEvent(directory, event) {
    appendJsonLine(factoryStatePath(directory, 'events.jsonl'), event);
}
export function readFactoryEvents(directory) {
    return readJsonLines(factoryStatePath(directory, 'events.jsonl'));
}
