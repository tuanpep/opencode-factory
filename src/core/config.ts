import type { LinearConfig } from './linear.ts'
import { z } from 'zod'
import { tryGit } from './git.ts'
import type { RunEnvPolicy } from './run-env.ts'
import { NO_LIMITS, type LimitsConfig } from './limits.ts'
import { NO_SANDBOX, type SandboxConfig } from './sandbox.ts'
import { isRecord, type WorkingPhase } from './types.ts'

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

type PhaseLimits = { maxAttempts: number; phaseTimeoutSeconds: number }

export interface FactoryConfig extends PhaseLimits {
  path: string
  test: string[] | undefined
  setup?: string[] | undefined
  timeoutSeconds: number
  env: string[]
  runner: Runner | undefined
  concurrency: number
  phaseLimits?: Partial<Record<WorkingPhase, Partial<PhaseLimits>>> | undefined
  /** The OpenCode model each phase runs on, as `provider/model` or `provider/model#variant`. A phase without one uses the person's OpenCode setting. */
  models?: Partial<Record<WorkingPhase, string>> | undefined
  /**
   * `risky`: under autoApprove, `factory auto` lands a small child without an independent review when no guard, claim
   * or test check objects to its diff. Absent means every child is reviewed.
   */
  review?: 'risky' | undefined
  /** What a phase run inherits from Factory's environment: `scrub` drops credentials, `allowlist` keeps only a base set. `runner.env` names always pass. */
  runEnv: RunEnvPolicy
  /** The check `factory auto` runs on an epic child's own commit before it starts a review. Absent means none. */
  verify?: string[] | undefined
  /** The check `factory auto` runs on each merged result before it moves the epic branch. */
  integrate?: string[] | undefined
  /** Tests outside the repository that the building agent never sees; run after `integrate` on each merged result. */
  holdout?: { command: string[]; path: string } | undefined
  /** Epic children building at once under `factory auto`, each in its own worktree. */
  autoConcurrency: number
  /**
   * Agents at once on this machine, across every Factory process (`factory run`, the daemon, each `factory auto`).
   * FACTORY_MAX_RUNS overrides it on one machine.
   */
  maxRuns: number
  /** Failed merges (conflict or failed check) before a child waits for a person. */
  maxMergeAttempts: number
  maxReviewRounds: number
  /** Globs a child may change only with a person's approval before it merges. */
  guardedPaths: string[]
  /**
   * Globs that always wait for a person, even under autoApprove, and that ship never pushes without a recorded release.
   * The defaults plus the project's own entries, less any default removed with "!<pattern>".
   */
  hardGuardedPaths: string[]
  /** Minutes without new log output before the Console flags a run as stuck. */
  stuckMinutes: number
  /**
   * Full auto: `factory auto` starts an epic and decides every approval itself (plan, late children, done and
   * cancel outcomes, guarded or out-of-claim changes, replans). The integrate check still gates every merge.
   */
  autoApprove: boolean
  qualification: 'off' | 'shadow' | 'enforce'
  /** Continue the builder's own session when an epic child comes back from review, a failed check or a merge. */
  resumeBuilder?: true
  /** Let a headless reviewer run bounded probes in a throwaway copy. Absent means off. */
  reviewChecks?: true
  /** Opt in to a separate, non-gating review of an automated candidate. Absent means off. */
  shadowReview?: true
  /** The OS boundary for phase runs: `none`, or `bwrap` on Linux and WSL2. */
  sandbox: SandboxConfig
  /** Memory, CPU, and process caps for each run (of-gci.4). Absent entries are not limited. */
  limits: LimitsConfig
  /** Ship a finished epic: push its branch, open a pull request, and optionally turn on auto-merge. Off when absent. */
  ship?: ShipConfig | undefined
  /** Plan in this Linear project instead of Beads. */
  linear?: LinearConfig | undefined
}

export function resolvePhaseLimit<K extends keyof PhaseLimits>(config: Pick<FactoryConfig, K | 'phaseLimits'>, phase: WorkingPhase | undefined, key: K): PhaseLimits[K] {
  return (phase ? config.phaseLimits?.[phase]?.[key] : undefined) ?? config[key]
}

export type MergeMethod = 'squash' | 'merge' | 'rebase'

export interface ShipConfig {
  /** `ready` opens a pull request ready for review; `draft` opens a draft, which cannot auto-merge. */
  pr: 'ready' | 'draft'
  /** The merge method GitHub uses once the base branch's requirements pass; `false` leaves the merge to a person. */
  autoMerge: MergeMethod | false
  /** The Git remote Factory pushes the epic branch to. */
  remote: string
  /** Delete the epic branch, here and on the remote, once the pull request merges. */
  deleteBranch: boolean
  /** Turn on auto-merge only when the base branch requires status checks; without them GitHub merges at once. */
  requireChecks: boolean
  /** Minutes `factory auto` keeps watching an open pull request before it stops; run it again to keep watching. */
  watchMinutes: number
  /** Full auto: fix rounds for a failing check or a conflict on the pull request before it waits for a person. 0 turns them off. */
  fixAttempts: number
}

// Changes that wait for a person before `factory auto` merges them: lockfiles, CI, migrations, auth, the Factory
// config itself. A project replaces the list with `guardedPaths`.
export const DEFAULT_GUARDED_PATHS = [
  '**/package-lock.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/bun.lockb', '**/Cargo.lock', '**/go.sum', '**/poetry.lock',
  '.github/**', '.gitlab-ci.yml', '**/migrations/**', '**/auth/**', 'factory.json', '.opencode/**',
]

// CI, Factory's own config, and its state: an agent that changes these changes the rules it runs under. They hold
// for a person even under autoApprove. A project's `hardGuardedPaths` extends the list; "!<pattern>" removes a default.
export const DEFAULT_HARD_GUARDED_PATHS = ['.github/workflows/**', '.github/actions/**', 'factory.json', '.opencode/**', '.beads/**']

/** The default hard guards plus the project's entries, less every default named as "!<pattern>". */
export function resolveHardGuardedPaths(entries: readonly string[]): string[] {
  const removed = new Set(entries.filter((entry) => entry.startsWith('!')).map((entry) => entry.slice(1)))
  const added = entries.filter((entry) => !entry.startsWith('!'))
  return [...new Set([...DEFAULT_HARD_GUARDED_PATHS.filter((entry) => !removed.has(entry)), ...added])]
}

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

const boundedInteger = (path: string, name: string, min: number, max: number) => {
  const error = `${path} ${name} must be an integer from ${min} to ${max}.`
  return z.number({ error }).int({ error }).min(min, { error }).max(max, { error })
}
const integer = (path: string, name: string, min: number, max: number, fallback: number) =>
  orDefault(boundedInteger(path, name, min, max), fallback)

function phaseLimitsSchema(path: string, name: string) {
  return {
    maxAttempts: boundedInteger(path, `${name}maxAttempts`, 1, 10),
    phaseTimeoutSeconds: boundedInteger(path, `${name}phaseTimeoutSeconds`, 60, 86400),
  }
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

export function parseShip(value: unknown, path: string = CONFIG_PATH): ShipConfig | undefined {
  if (value === undefined || value === null || value === false) return undefined
  const spec = value === true ? {} : value
  if (!isRecord(spec)) throw new Error(`${path} ship must be an object such as { "autoMerge": "squash" }, or true.`)
  const methods = `${path} ship.autoMerge must be "squash", "merge", "rebase", or false.`
  const schema = z.object({
    pr: orDefault(z.enum(['ready', 'draft'], { error: `${path} ship.pr must be "ready" or "draft".` }), 'ready'),
    autoMerge: orDefault(z.union([z.enum(['squash', 'merge', 'rebase']), z.literal(false)], { error: methods }), false),
    remote: orDefault(z.string({ error: `${path} ship.remote must name a Git remote.` }).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { error: `${path} ship.remote must name a Git remote.` }), 'origin'),
    deleteBranch: orDefault(z.boolean({ error: `${path} ship.deleteBranch must be true or false.` }), true),
    requireChecks: orDefault(z.boolean({ error: `${path} ship.requireChecks must be true or false.` }), true),
    watchMinutes: integer(path, 'ship.watchMinutes', 0, 1440, 60),
    fixAttempts: integer(path, 'ship.fixAttempts', 0, 10, 2),
  })
  const ship = parseWith(schema, spec)
  if (ship.pr === 'draft' && ship.autoMerge) throw new Error(`${path} ship: a draft pull request cannot auto-merge. Set "pr": "ready" or "autoMerge": false.`)
  return ship
}

/** `"none"`, `"bwrap"`, `{ "mode": "bwrap", "required": true }`, or `{ "mode": "container", "image": "...", "engine": "podman", "network": "none" }`. Absent means `none`. */
export function parseSandbox(value: unknown, path: string = CONFIG_PATH): SandboxConfig {
  if (value === undefined || value === null) return NO_SANDBOX
  const spec = typeof value === 'string' ? { mode: value } : value
  const shape = `${path} sandbox must be "none", "bwrap", { "mode": "bwrap", "required": true, "checks": false }, or { "mode": "container", "image": "<image>" }.`
  if (!isRecord(spec)) throw new Error(shape)
  const container = spec.mode === 'container'
  const paths = (name: string) => orDefault(z.array(z.string({ error: `${path} sandbox.${name} must list absolute paths.` }).refine((entry) => entry.startsWith('/'), { error: `${path} sandbox.${name} must list absolute paths.` }), { error: `${path} sandbox.${name} must list absolute paths.` }), [])
  const schema = z.object({
    mode: orDefault(z.enum(['none', 'bwrap', 'container'], { error: shape }), 'none'),
    required: orDefault(z.boolean({ error: `${path} sandbox.required must be true or false.` }), false),
    network: container
      ? orDefault(z.enum(['full', 'none'], { error: `${path} sandbox.network must be "full" or "none".` }), 'full')
      : orDefault(z.literal('full', { error: `${path} sandbox.network must be "full"; the allowlist proxy and "off" are not built yet.` }), 'full'),
    readOnly: paths('readOnly'),
    readWrite: paths('readWrite'),
    checks: orDefault(z.boolean({ error: `${path} sandbox.checks must be true or false.` }), true),
    ...(container ? {
      engine: z.enum(['docker', 'podman'], { error: `${path} sandbox.engine must be "docker" or "podman".` }).optional(),
      image: z.string({ error: `${path} sandbox.image is required for mode "container": a pinned image reference such as "registry/name@sha256:...".` }).trim().min(1, { error: `${path} sandbox.image must not be empty.` }).refine((image) => !image.startsWith('-') && !/\s/.test(image), { error: `${path} sandbox.image must be an image reference.` }),
    } : {}),
  })
  const parsed = parseWith(schema, spec)
  return parsed as SandboxConfig
}

/** `{ "memoryMB": 4096, "cpus": 2, "pids": 512, "required": false }`. Every number is positive; absent means no limit. */
export function parseLimits(value: unknown, path: string = CONFIG_PATH): LimitsConfig {
  if (value === undefined || value === null) return NO_LIMITS
  const shape = `${path} limits must be { "memoryMB": 4096, "cpus": 2, "pids": 512, "required": false }.`
  if (!isRecord(value)) throw new Error(shape)
  const positive = (name: string, whole: boolean) => {
    const error = `${path} limits.${name} must be a positive ${whole ? 'whole ' : ''}number.`
    const number = z.number({ error }).positive({ error }).finite({ error })
    return (whole ? number.int({ error }) : number).optional()
  }
  const schema = z.object({
    memoryMB: positive('memoryMB', false),
    cpus: positive('cpus', false),
    pids: positive('pids', true),
    required: orDefault(z.boolean({ error: `${path} limits.required must be true or false.` }), false),
  })
  const parsed = parseWith(schema, value)
  const out: LimitsConfig = { required: parsed.required }
  if (parsed.memoryMB !== undefined) out.memoryMB = parsed.memoryMB
  if (parsed.cpus !== undefined) out.cpus = parsed.cpus
  if (parsed.pids !== undefined) out.pids = parsed.pids
  return out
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
  const globalPhaseLimits = phaseLimitsSchema(path, '')
  const override = (phase: WorkingPhase) => {
    const name = `phaseLimits.${phase}`
    const limits = phaseLimitsSchema(path, `${name}.`)
    return z.strictObject({ maxAttempts: limits.maxAttempts.optional(), phaseTimeoutSeconds: limits.phaseTimeoutSeconds.optional() }, {
      error: `${path} ${name} must be an object with optional maxAttempts and phaseTimeoutSeconds.`,
    }).optional()
  }
  const model = (phase: WorkingPhase) => {
    const error = `${path} models.${phase} must be an OpenCode model such as "provider/model" or "provider/model#variant".`
    return z.string({ error }).regex(/^[\w.-]+\/[\w./:-]+(?:#[\w.-]+)?$/, { error }).optional()
  }
  const schema = z.object({
    test: requireTest ? test : test.optional(),
    setup: argv(path, 'setup').optional(),
    timeoutSeconds: integer(path, 'timeoutSeconds', 1, 3600, 600),
    env: envNames(path, 'env'),
    concurrency: integer(path, 'concurrency', 1, 8, 1),
    maxAttempts: orDefault(globalPhaseLimits.maxAttempts, 2),
    phaseTimeoutSeconds: orDefault(globalPhaseLimits.phaseTimeoutSeconds, 3600),
    phaseLimits: z.strictObject({ triage: override('triage'), planning: override('planning'), building: override('building'), review: override('review') }, {
      error: `${path} phaseLimits must be an object keyed by triage, planning, building, or review.`,
    }).optional(),
    models: z.strictObject({ triage: model('triage'), planning: model('planning'), building: model('building'), review: model('review') }, {
      error: `${path} models must be an object keyed by triage, planning, building, or review.`,
    }).optional(),
    review: orDefault(z.enum(['always', 'risky'], { error: `${path} review must be "always" or "risky".` }), 'always'),
    runEnv: orDefault(z.enum(['scrub', 'allowlist'], { error: `${path} runEnv must be "scrub" or "allowlist".` }), 'scrub'),
    verify: argv(path, 'verify').optional(),
    integrate: argv(path, 'integrate').optional(),
    holdout: z.object({
      command: argv(path, 'holdout.command'),
      path: z.string({ error: `${path} holdout.path must be a directory outside the repository.` }).min(1, { error: `${path} holdout.path must be a directory outside the repository.` }),
    }, { error: `${path} holdout must be { "command": [...], "path": "../repo-holdout" }.` }).optional(),
    autoConcurrency: integer(path, 'autoConcurrency', 1, 8, 3),
    maxRuns: integer(path, 'maxRuns', 1, 64, 2),
    maxMergeAttempts: integer(path, 'maxMergeAttempts', 1, 10, 2),
    maxReviewRounds: integer(path, 'maxReviewRounds', 1, 10, 2),
    stuckMinutes: integer(path, 'stuckMinutes', 1, 1440, 20),
    autoApprove: orDefault(z.boolean({ error: `${path} autoApprove must be true or false.` }), false),
    qualification: orDefault(z.enum(['off', 'shadow', 'enforce'], { error: `${path} qualification must be off, shadow or enforce.` }), 'off'),
    resumeBuilder: orDefault(z.boolean({ error: `${path} resumeBuilder must be true or false.` }), false),
    reviewChecks: orDefault(z.boolean({ error: `${path} reviewChecks must be true or false.` }), false),
    shadowReview: orDefault(z.boolean({ error: `${path} shadowReview must be true or false.` }), false),
    guardedPaths: orDefault(
      z.array(z.string({ error: `${path} guardedPaths must list path globs.` }).min(1), { error: `${path} guardedPaths must list path globs.` }),
      DEFAULT_GUARDED_PATHS,
    ),
    hardGuardedPaths: orDefault(
      z.array(z.string({ error: `${path} hardGuardedPaths must list path globs.` }).min(1), { error: `${path} hardGuardedPaths must list path globs.` }),
      [],
    ).transform((entries) => resolveHardGuardedPaths(entries)),
  })
  const { phaseLimits, shadowReview, reviewChecks, resumeBuilder, models, review, ...parsed } = parseWith(schema, config)
  // Do not change approval fingerprints for projects that do not opt in.
  const linear = config.linear === undefined ? undefined : parseWith(z.strictObject({ project: z.string({ error: `${path} linear.project must be a Linear project ID.` }).min(1, { error: `${path} linear.project must be a Linear project ID.` }) }, {
    error: `${path} linear must be { "project": "<Linear project ID>" }.`,
  }), config.linear)
  // An issue turns Done when its pull request merges. Without shipping it never would.
  if (linear && !config.ship) throw new Error(`${path} linear needs "ship", for example "ship": { "autoMerge": "squash" }: an issue is Done in Linear when its pull request merges.`)
  const runner = parseRunner(config.runner, path)
  if (models && runner && runner.host !== 'opencode') throw new Error(`${path} models needs "runner": "opencode". Put the model in your own runner.command instead.`)
  if (models?.review && shadowReview) throw new Error(`${path} models.review cannot be combined with shadowReview, which compares against the review agent's own model. Set that model in your OpenCode config instead.`)
  if (review === 'risky' && !parsed.autoApprove) throw new Error(`${path} review "risky" needs "autoApprove": true. Without it, a review approval is yours to give.`)
  return { path, ...parsed, ...(models ? { models } : {}), ...(review === 'risky' ? { review } : {}), ...(linear ? { linear } : {}), ...(phaseLimits ? { phaseLimits } : {}), ...(shadowReview ? { shadowReview: true } : {}), ...(reviewChecks ? { reviewChecks: true } : {}), ...(resumeBuilder ? { resumeBuilder: true } : {}), runner, ship: parseShip(config.ship, path), sandbox: parseSandbox(config.sandbox, path), limits: parseLimits(config.limits, path) }
}

export function readCommittedFile(directory: string, path: string): string | undefined {
  return tryGit(directory, ['show', `HEAD:${path}`], { timeout: 10000 })
}

/**
 * A warning when the working tree's config differs from the committed copy, which is the only one Factory reads.
 * Undefined when they match or the directory is not a Git checkout.
 */
export function uncommittedConfigNote(directory: string): string | undefined {
  const status = tryGit(directory, ['status', '--porcelain', '--', ...CONFIG_PATHS], { timeout: 10000 })
  const paths = (status ?? '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => line.slice(3).trim())
  if (!paths.length) return undefined
  return `Uncommitted changes in ${paths.join(', ')} are ignored: Factory reads only the committed copy. Commit the file to apply them.`
}

/** `text` with the uncommitted-config warning appended when there is one. */
export function withConfigNote(directory: string, text: string): string {
  const note = uncommittedConfigNote(directory)
  return note ? `${text}\n\n${note}` : text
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
