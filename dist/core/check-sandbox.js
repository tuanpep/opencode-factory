import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { approverDir } from './approver.js';
import { resolveHoldoutPath } from './holdout.js';
import { decideLimits, probeLimiter, wrapLimits } from './limits.js';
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
 * `run`, with `test`, `verify`, `integrate`, and `holdout` under bwrap when `config.sandbox` asks for it and `checks` is on, and
 * under `config.limits` (systemd-run or prlimit) when limits are set. The holdout command is the one whose environment
 * has `FACTORY_HOLDOUT`; `setup` is the configured setup argv and is neither sandboxed nor limited.
 * Without a working bwrap it falls back to `run` with one warning, or refuses when `sandbox.required`. Limits that
 * cannot be applied warn once, or refuse when `limits.required`.
 */
export function sandboxedRun(run, config, { probe = probeBwrap, limiterProbe = probeLimiter, warn, env: hostEnv = process.env } = {}) {
    const bwrap = config.sandbox.mode === 'bwrap' && config.sandbox.checks;
    const limited = config.limits.memoryMB !== undefined || config.limits.cpus !== undefined || config.limits.pids !== undefined;
    if (!bwrap && !limited)
        return run;
    let decision;
    let limits;
    let warned = false;
    let limitWarned = false;
    return async (command, options) => {
        if (same(config.setup, command))
            return run(command, options);
        let argv = [...command];
        if (bwrap) {
            decision ??= decideSandbox(config.sandbox, probe);
            if (decision.refuse)
                return { exit: null, signal: null, timedOut: false, error: decision.refuse, output: decision.refuse };
            if (decision.mode !== 'bwrap') {
                if (!warned)
                    warn?.(`factory: sandbox "bwrap" was not used for checks (${decision.reason}); test, verify, integrate, and holdout run on the host.`);
                warned = true;
            }
            else {
                const wrapped = checkArgv(command, options.cwd, config, options.env, hostEnv);
                if (wrapped)
                    argv = wrapped;
                else {
                    const message = `sandbox: ${options.cwd} is not a Git checkout, so the check cannot be sandboxed.`;
                    if (config.sandbox.required)
                        return { exit: null, signal: null, timedOut: false, error: message, output: message };
                    if (!warned)
                        warn?.(`factory: ${message} It runs on the host.`);
                    warned = true;
                }
            }
        }
        if (limited) {
            limits ??= decideLimits(config.limits, limiterProbe);
            if (limits.refuse)
                return { exit: null, signal: null, timedOut: false, error: limits.refuse, output: limits.refuse };
            if (limits.warning && !limitWarned)
                warn?.(`factory: ${limits.warning}`);
            limitWarned = true;
            argv = wrapLimits(limits.prefix, argv);
        }
        return run(argv, options);
    };
}
