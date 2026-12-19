import { z } from 'zod'
import { tryGit } from './git.ts'
import { isRecord } from './types.ts'

// The project's Factory config. Only the committed copy at HEAD counts: an edit in the working tree, or text in
// an issue, cannot change what Factory executes. `factory.json` wins; `.opencode/factory.json` is the older place.
export const CONFIG_PATHS = ['factory.json', '.opencode/factory.json'] as const
export const CONFIG_PATH = CONFIG_PATHS[0]

export interface RunnerSpec {
  command: string[]
  stdin?: boolean
  env?: string[]
  /** `opencode`: the run is an OpenCode session that ends the phase with the plugin's tools and streams JSON events. */
  host?: 'opencode'
}

export const RUNNER_PRESETS: Record<string, RunnerSpec> = {
  // One OpenCode session per phase, on a private server so the plugin sees FACTORY_RUN and records approvals instead
  // of prompting. `{agent}` is the phase's hidden agent (factory-run-<phase>), whose permissions OpenCode enforces.
  opencode: {
    command: ['opencode', 'run', '--standalone', '--format', 'json', '--agent', '{agent}', '--title', 'Factory {issue} {phase}', '{prompt}'],
    host: 'opencode',
  },
}
const PLACEHOLDERS = ['{prompt}', '{promptFile}']

export interface Runner {
  name: string
  command: string[]
  stdin: boolean
  env: string[]
  /** `opencode` for the session runner; `cli` for any other command, which ends the phase with `factory` commands. */
  host: 'opencode' | 'cli'
}

export interface FactoryConfig {
  path: string
  test: string[] | undefined
  setup?: string[] | undefined
  timeoutSeconds: number
  env: string[]
  runner: Runner | undefined
  concurrency: number
  maxAttempts: number
  phaseTimeoutSeconds: number
  /** The check `factory auto` runs on each merged result before it moves the epic branch. */
  integrate?: string[] | undefined
  /** Epic children building at once under `factory auto`, each in its own worktree. */
  autoConcurrency: number
  /** Failed merges (conflict or failed check) before a child waits for a person. */
  maxMergeAttempts: number
  /** Globs a child may change only with a person's approval before it merges. */
  guardedPaths: string[]
  /** Minutes without new log output before the web board flags a run as stuck. */
  stuckMinutes: number
  /**
   * Full auto: `factory auto` starts an epic and decides every approval itself (plan, late children, done and
   * cancel outcomes, guarded or out-of-claim changes, replans). The integrate check still gates every merge.
   */
  autoApprove: boolean
}

// Changes that wait for a person before `factory auto` merges them: lockfiles, CI, migrations, auth, the Factory
// config itself. A project replaces the list with `guardedPaths`.
export const DEFAULT_GUARDED_PATHS = [
  '**/package-lock.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/bun.lockb', '**/Cargo.lock', '**/go.sum', '**/poetry.lock',
  '.github/**', '.gitlab-ci.yml', '**/migrations/**', '**/auth/**', 'factory.json', '.opencode/**',
]

// Schema pieces. Each carries the message a person sees, naming the file it came from.
const argv = (path: string, name: string) => {
  const error = `${path} ${name} must be a non-empty array of strings (a program and its arguments, run without a shell).`
  return z.array(z.string({ error }).min(1, { error }), { error }).min(1, { error })
}

// A missing or null setting takes the default.
const orDefault = <T extends z.ZodType>(schema: T, fallback: z.input<T>) => z.preprocess((value) => value ?? fallback, schema)

const envNames = (path: string, name: string) => {
  const error = `${path} ${name} must list variable names to pass through.`
  return orDefault(z.array(z.string({ error }).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, { error }), { error }), [])
}

const integer = (path: string, name: string, min: number, max: number, fallback: number) => {
  const error = `${path} ${name} must be an integer from ${min} to ${max}.`
  return orDefault(z.number({ error }).int({ error }).min(min, { error }).max(max, { error }), fallback)
}

/** Throws the first problem zod found, as a plain Error with the schema's message. */
function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value)
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'Invalid Factory config.')
  return result.data
}

export function parseRunner(value: unknown, path: string = CONFIG_PATH): Runner | undefined {
  if (value === undefined) return undefined
  const spec = typeof value === 'string' ? (Object.hasOwn(RUNNER_PRESETS, value) ? RUNNER_PRESETS[value] : undefined) : value
  if (!isRecord(spec)) {
    throw new Error(`${path} runner must be ${Object.keys(RUNNER_PRESETS).map((name) => `"${name}"`).join(' or ')}, or { "command": [...] }.`)
  }
  const schema = z.object({
    command: argv(path, 'runner.command'),
    env: envNames(path, 'runner.env'),
  })
  const { command, env } = parseWith(schema, spec)
  const stdin = spec.stdin === true
  const slots = command.filter((part) => PLACEHOLDERS.some((slot) => part.includes(slot))).length
  if (!stdin && slots === 0) throw new Error(`${path} runner.command must contain {prompt} or {promptFile}, or set "stdin": true.`)
  const host = typeof value === 'string' && spec.host === 'opencode' ? 'opencode' : 'cli'
  return { name: typeof value === 'string' ? value : 'command', command, stdin, env, host }
}

export interface ParseConfigOptions {
  path?: string
  requireTest?: boolean
}

export function parseFactoryConfig(text: string, { path = CONFIG_PATH, requireTest = true }: ParseConfigOptions = {}): FactoryConfig {
  let config: unknown
  try {
    config = JSON.parse(text)
  } catch {
    throw new Error(`${path} at HEAD is not valid JSON.`)
  }
  if (!isRecord(config)) throw new Error(`${path} must be a JSON object.`)
  const test = argv(path, 'test').refine((parts) => parts.filter((part) => part.includes('{test}')).length === 1, {
    error: `${path} test must contain {test} exactly once, where the test file path goes.`,
  })
  const schema = z.object({
    test: requireTest ? test : test.optional(),
    setup: argv(path, 'setup').optional(),
    timeoutSeconds: integer(path, 'timeoutSeconds', 1, 3600, 600),
    env: envNames(path, 'env'),
    concurrency: integer(path, 'concurrency', 1, 8, 1),
    maxAttempts: integer(path, 'maxAttempts', 1, 10, 2),
    phaseTimeoutSeconds: integer(path, 'phaseTimeoutSeconds', 60, 86400, 3600),
    integrate: argv(path, 'integrate').optional(),
    autoConcurrency: integer(path, 'autoConcurrency', 1, 8, 3),
    maxMergeAttempts: integer(path, 'maxMergeAttempts', 1, 10, 2),
    stuckMinutes: integer(path, 'stuckMinutes', 1, 1440, 20),
    autoApprove: orDefault(z.boolean({ error: `${path} autoApprove must be true or false.` }), false),
    guardedPaths: orDefault(
      z.array(z.string({ error: `${path} guardedPaths must list path globs.` }).min(1), { error: `${path} guardedPaths must list path globs.` }),
      DEFAULT_GUARDED_PATHS,
    ),
  })
  const parsed = parseWith(schema, config)
  return { path, ...parsed, runner: parseRunner(config.runner, path) }
}

export function readCommittedFile(directory: string, path: string): string | undefined {
  return tryGit(directory, ['show', `HEAD:${path}`], { timeout: 10000 })
}

export function readFactoryConfig(directory: string, { requireTest = true }: { requireTest?: boolean } = {}): FactoryConfig {
  for (const path of CONFIG_PATHS) {
    const text = readCommittedFile(directory, path)
    if (text !== undefined) return parseFactoryConfig(text, { path, requireTest })
  }
  if (!requireTest) return parseFactoryConfig('{}', { requireTest: false })
  throw new Error(
    `Factory runs only a test command committed in ${CONFIG_PATH}, for example {"test": ["npm", "test", "--", "{test}"]}. Commit one, then retry. Issue text never supplies the command.`,
  )
}
