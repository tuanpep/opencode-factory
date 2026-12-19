import { spawn } from 'node:child_process';
/** Kills a whole process group by its leader's PID. Returns false when nothing was there to kill. */
export function killProcessGroup(pid) {
    try {
        if (process.platform === 'win32')
            process.kill(pid, 'SIGKILL');
        else
            process.kill(-pid, 'SIGKILL');
        return true;
    }
    catch {
        return false;
    }
}
// Kills the whole process group, so a test runner's children die with it.
function killGroup(child) {
    try {
        if (process.platform === 'win32' || child.pid === undefined)
            child.kill();
        else
            process.kill(-child.pid, 'SIGKILL');
    }
    catch { }
}
/** How long to wait for `close` after the group was killed before settling anyway. */
export const KILL_GRACE_MS = 5000;
// Runs a program without a shell in its own process group, with a hard timeout. Never rejects, and always settles:
// a grandchild that left the group can hold the output pipes open, so after a kill it settles without `close`.
export function spawnGroup(command, options) {
    const [program, ...args] = command;
    return new Promise((resolve) => {
        let child;
        try {
            if (!program)
                throw new Error('Empty command.');
            child = spawn(program, args, {
                cwd: options.cwd,
                env: options.env,
                shell: false,
                windowsHide: true,
                detached: process.platform !== 'win32',
                stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
            });
        }
        catch (error) {
            resolve({ exit: null, signal: null, timedOut: false, error: error instanceof Error ? error.message : String(error) });
            return;
        }
        if (child.pid !== undefined) {
            try {
                options.onSpawn?.(child.pid);
            }
            catch { }
        }
        let timedOut = false;
        let settled = false;
        let grace;
        let exited;
        const kill = () => {
            killGroup(child);
            grace ??= setTimeout(() => {
                child.stdout?.destroy();
                child.stderr?.destroy();
                finish({ exit: exited?.exit ?? null, signal: exited?.signal ?? 'SIGKILL', timedOut, error: 'The process did not release its output after it was killed.' });
            }, options.killGraceMs ?? KILL_GRACE_MS);
            grace.unref?.();
        };
        const timer = setTimeout(() => {
            timedOut = true;
            kill();
        }, options.timeoutSeconds * 1000);
        const abort = () => kill();
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            clearTimeout(grace);
            options.signal?.removeEventListener('abort', abort);
            resolve(result);
        };
        if (options.signal?.aborted)
            abort();
        else
            options.signal?.addEventListener('abort', abort, { once: true });
        if (options.onOutput) {
            child.stdout?.on('data', options.onOutput);
            child.stderr?.on('data', options.onOutput);
        }
        if (options.input !== undefined && child.stdin) {
            child.stdin.on('error', () => { });
            child.stdin.end(options.input);
        }
        child.on('error', (error) => finish({ exit: null, signal: null, timedOut, error: error.message }));
        child.on('exit', (exit, signal) => (exited = { exit, signal }));
        child.on('close', (exit, signal) => finish({ exit, signal, timedOut }));
    });
}
