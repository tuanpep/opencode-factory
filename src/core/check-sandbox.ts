import { mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { approverDir } from './approver.ts'
import type { FactoryConfig } from './config.ts'
import { resolveHoldoutPath } from './holdout.ts'
import { checkBwrapArgs, decideSandbox, probeBwrap, sandboxReadOnlyPaths, wrapCommand, type BwrapProbe } from './sandbox.ts'
import type { CommandOptions, CommandResult } from './stations.ts'
import { runGit } from './worktree.ts'

// Runs the commands that execute agent-written code (`test`, `integrate`, `holdout`) under bwrap (design: docs/SANDBOX.md,
// issue C). It wraps any `runCommand`, so the merge queue, the ship watch, a single issue's landing, and the repro and
// fix checks share one rule. `setup` is passed through unchanged: it needs the network and writes dependencies.

type Run = (command: string[], options: CommandOptions) => Promise<CommandResult>

export interface CheckSandboxOptions {
  /** Tests replace the bwrap probe. */
  probe?: () => BwrapProbe
  /** Where the fallback warning goes. Default: nowhere. */
  warn?: (message: string) => void
  /** The environment used to find the home, the approver directory, and PATH. */
  env?: NodeJS.ProcessEnv
}

const same = (a: readonly string[] | undefined, b: readonly string[]) => !!a && a.length === b.length && a.every((part, i) => part === b[i])

const realPath = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/** The command-line for `cwd`: the bwrap argv, or why it cannot be built. */
export function checkArgv(command: readonly string[], cwd: string, config: FactoryConfig, env: NodeJS.ProcessEnv, hostEnv: NodeJS.ProcessEnv = process.env): string[] | undefined {
  const common = runGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: 10000 }).stdout.trim()
  if (!common) return undefined
  const gitCommonDir = realPath(common)
  const top = runGit(cwd, ['rev-parse', '--show-toplevel'], { timeout: 10000 }).stdout.trim() || cwd
  const worktree = realPath(top)
  try {
    mkdirSync(join(gitCommonDir, 'factory'), { recursive: true })
  } catch {}
  let hidden: string | undefined
  if (config.holdout) {
    try {
      // The holdout path is relative to the main checkout, which is the common directory's parent.
      hidden = resolveHoldoutPath(config.holdout, basename(gitCommonDir) === '.git' ? dirname(gitCommonDir) : worktree)
    } catch {}
  }
  const holdoutRun = env.FACTORY_HOLDOUT !== undefined
  const home = env.HOME || hostEnv.HOME || homedir()
  const args = checkBwrapArgs({
    worktree, chdir: cwd, gitCommonDir, home, holdout: holdoutRun ? env.FACTORY_HOLDOUT : hidden, holdoutRun, approverDir: approverDir(hostEnv),
    readOnly: [...sandboxReadOnlyPaths({ env, home, program: command[0] }), ...config.sandbox.readOnly],
  })
  return wrapCommand(args, command)
}

/**
 * `run`, with `test`, `integrate`, and `holdout` under bwrap when `config.sandbox` asks for it and `checks` is on.
 * The holdout command is the one whose environment has `FACTORY_HOLDOUT`; `setup` is the configured setup argv.
 * Without a working bwrap it falls back to `run` with one warning, or refuses when `sandbox.required`.
 */
export function sandboxedRun(run: Run, config: FactoryConfig, { probe = probeBwrap, warn, env: hostEnv = process.env }: CheckSandboxOptions = {}): Run {
  if (config.sandbox.mode !== 'bwrap' || !config.sandbox.checks) return run
  let decision: ReturnType<typeof decideSandbox> | undefined
  let warned = false
  return async (command, options) => {
    if (same(config.setup, command)) return run(command, options)
    decision ??= decideSandbox(config.sandbox, probe)
    if (decision.refuse) return { exit: null, signal: null, timedOut: false, error: decision.refuse, output: decision.refuse }
    if (decision.mode !== 'bwrap') {
      if (!warned) warn?.(`factory: sandbox "bwrap" was not used for checks (${decision.reason}); test, integrate, and holdout run on the host.`)
      warned = true
      return run(command, options)
    }
    const argv = checkArgv(command, options.cwd, config, options.env, hostEnv)
    if (!argv) {
      const message = `sandbox: ${options.cwd} is not a Git checkout, so the check cannot be sandboxed.`
      if (config.sandbox.required) return { exit: null, signal: null, timedOut: false, error: message, output: message }
      if (!warned) warn?.(`factory: ${message} It runs on the host.`)
      warned = true
      return run(command, options)
    }
    return run(argv, options)
  }
}
