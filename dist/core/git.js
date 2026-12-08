import { spawnSync } from 'node:child_process';
// Runs git in a checkout. Returns stdout, or undefined when git fails; `git` throws instead.
export function tryGit(directory, args, { timeout = 30000 } = {}) {
    const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', timeout, windowsHide: true });
    return result.error || result.status !== 0 ? undefined : (result.stdout ?? '');
}
export function git(directory, args, options) {
    const output = tryGit(directory, args, options);
    if (output === undefined)
        throw new Error(`git ${args[0]} failed in the checkout.`);
    return output;
}
export const isAbsolute = (path) => /^(?:\/|[A-Za-z]:[\\/])/.test(path);
