import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { approverDir } from './approver.js';
import { resolveHoldoutPath } from './holdout.js';
import { checkBwrapArgs, decideSandbox, probeBwrap, sandboxReadOnlyPaths, wrapCommand } from './sandbox.js';
import { runGit } from './worktree.js';
const same = (a, b) => !!a && a.length === b.length && a.every((part, i) => part === b[i]);
const realPath = (path) => {
    try {
        return realpathSync(path);
    }
    catch {
        return resolve(path);
    }
};
/** The command-line for `cwd`: the bwrap argv, or why it cannot be built. */
export function checkArgv(command, cwd, config, env, hostEnv = process.env) {
    const common = runGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: 10000 }).stdout.trim();
    if (!common)
        return undefined;
    const gitCommonDir = realPath(common);
    const top = runGit(cwd, ['rev-parse', '--show-toplevel'], { timeout: 10000 }).stdout.trim() || cwd;
    const worktree = realPath(top);
    try {
        mkdirSync(join(gitCommonDir, 'factory'), { recursive: true });
    }
    catch { }
    let hidden;
    if (config.holdout) {
        try {
            // The holdout path is relative to the main checkout, which is the common directory's parent.
            hidden = resolveHoldoutPath(config.holdout, basename(gitCommonDir) === '.git' ? dirname(gitCommonDir) : worktree);
        }
        catch { }
    }
    const holdoutRun = env.FACTORY_HOLDOUT !== undefined;
    const home = env.HOME || hostEnv.HOME || homedir();
    const args = checkBwrapArgs({
        worktree, chdir: cwd, gitCommonDir, home, holdout: holdoutRun ? env.FACTORY_HOLDOUT : hidden, holdoutRun, approverDir: approverDir(hostEnv),
        readOnly: [...sandboxReadOnlyPaths({ env, home, program: command[0] }), ...config.sandbox.readOnly],
    });
    return wrapCommand(args, command);
}
/**
 * `run`, with `test`, `integrate`, and `holdout` under bwrap when `config.sandbox` asks for it and `checks` is on.
 * The holdout command is the one whose environment has `FACTORY_HOLDOUT`; `setup` is the configured setup argv.
 * Without a working bwrap it falls back to `run` with one warning, or refuses when `sandbox.required`.
 */
export function sandboxedRun(run, config, { probe = probeBwrap, warn, env: hostEnv = process.env } = {}) {
    if (config.sandbox.mode !== 'bwrap' || !config.sandbox.checks)
        return run;
    let decision;
    let warned = false;
    return async (command, options) => {
        if (same(config.setup, command))
            return run(command, options);
        decision ??= decideSandbox(config.sandbox, probe);
        if (decision.refuse)
            return { exit: null, signal: null, timedOut: false, error: decision.refuse, output: decision.refuse };
        if (decision.mode !== 'bwrap') {
            if (!warned)
                warn?.(`factory: sandbox "bwrap" was not used for checks (${decision.reason}); test, integrate, and holdout run on the host.`);
            warned = true;
            return run(command, options);
        }
        const argv = checkArgv(command, options.cwd, config, options.env, hostEnv);
        if (!argv) {
            const message = `sandbox: ${options.cwd} is not a Git checkout, so the check cannot be sandboxed.`;
            if (config.sandbox.required)
                return { exit: null, signal: null, timedOut: false, error: message, output: message };
            if (!warned)
                warn?.(`factory: ${message} It runs on the host.`);
            warned = true;
            return run(command, options);
        }
        return run(argv, options);
    };
}
