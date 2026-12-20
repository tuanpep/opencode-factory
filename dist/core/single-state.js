import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './json.js';
import { factoryStatePath } from './state.js';
const statePath = (directory, issue) => factoryStatePath(directory, `single/${issue}.json`);
export function readSingleState(directory, issue) {
    let path;
    try {
        path = statePath(directory, issue);
    }
    catch {
        return undefined;
    }
    if (!existsSync(path))
        return undefined;
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    }
    catch {
        throw new Error(`${path} is not valid JSON; fix or remove it.`);
    }
}
export function saveSingleState(directory, state) {
    writeJsonAtomic(statePath(directory, state.issue), state);
}
export function readSingleStates(directory) {
    let dir;
    try {
        dir = factoryStatePath(directory, 'single');
    }
    catch {
        return [];
    }
    if (!existsSync(dir))
        return [];
    return readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .flatMap((name) => {
        try {
            return [JSON.parse(readFileSync(join(dir, name), 'utf8'))];
        }
        catch {
            return [];
        }
    });
}
/** The worktree a single issue builds in, when it has one and it exists on disk. Without one the issue builds in the main checkout. */
export function singleWorkdir(directory, issue) {
    const state = readSingleState(directory, issue);
    return state && !state.landed && existsSync(join(state.worktree, '.git')) ? state.worktree : undefined;
}
