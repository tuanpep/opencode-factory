import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { isIssueID, readBeadsIssue } from './beads.ts'
import { phaseOf } from './board.ts'
import { readFactoryConfig, type FactoryConfig } from './config.ts'
import { git } from './git.ts'
import { writeJson } from './json.ts'
import { isTestFile } from './worktree.ts'
import { sandboxedRun } from './check-sandbox.ts'
import { spawnGroup } from './process.ts'
import { appendFactoryEvent, factoryStatePath, recordStateWrite } from './state.ts'
import { isRecord, type AppendEvent, type BeadsClient } from './types.ts'

const testPathPattern = /^(?!\.git\/)(?:\.?[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*\/)*[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$/
const BASE_ENV = ['PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']
const OUTPUT_LIMIT = 4000

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')

export function commandEnv(names: string[], source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CI: '1' }
  for (const name of [...BASE_ENV, ...names]) if (source[name] !== undefined) env[name] = source[name]
  return env
}

export interface CommandResult {
  exit: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  error?: string
  output: string
}

export interface CommandOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutSeconds: number
  signal?: AbortSignal | undefined
}

// Runs a committed command and keeps the tail of its output.
export async function runCommand(command: string[], options: CommandOptions): Promise<CommandResult> {
  let output = ''
  const result = await spawnGroup(command, {
    ...options,
    onOutput: (chunk) => {
      output = (output + chunk).slice(-OUTPUT_LIMIT * 4)
    },
  })
  return { ...result, output: output.slice(-OUTPUT_LIMIT) }
}

// The test must be one existing repo-relative file.
function checkTestPath(directory: string, test: unknown): asserts test is string {
  if (typeof test !== 'string' || test.length > 240 || !testPathPattern.test(test) || test.split('/').some((part) => part === '..' || part === '.')) {
    throw new Error('The test must be one repo-relative file path.')
  }
  const path = join(directory, ...test.split('/'))
  if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error(`Test file not found: ${test}`)
}

const testPath = (directory: string, test: string) => join(directory, ...test.split('/'))

// Returns the issue ID once Beads confirms the issue sits in one of `phases`.
async function checkIssue(directory: string, key: unknown, phases: string[], beads: Pick<BeadsClient, 'show'>): Promise<string> {
  if (!isIssueID(key)) throw new Error('Factory needs a Beads issue ID.')
  const issue = await beads.show(directory, key)
  if (issue?.id !== key) throw new Error('Beads returned an invalid issue.')
  const phase = phaseOf(issue.labels)
  if (!phase || !phases.includes(phase)) throw new Error(`${key} is in phase ${phase ?? 'none'}; this station runs only in ${phases.join(' or ')}.`)
  return key
}

const fill = (command: string[], test: string) => command.map((part) => part.replace('{test}', test))

// What a repro leaves behind for the fix check. It sits in the Git directory, so read it back with care.
const ReproReceipt = z.object({
  kind: z.literal('factory-repro-v1'),
  issue: z.string(),
  base: z.string(),
  test: z.string(),
  testHash: z.string(),
  command: z.array(z.string()),
  setup: z.object({ command: z.array(z.string()), exit: z.number().nullable(), timedOut: z.boolean() }).optional(),
  expect: z.string().optional(),
  exit: z.number().nullable(),
  timedOut: z.boolean(),
  output: z.string(),
  verdict: z.enum(['failing', 'passes-on-base', 'fails-differently', 'inconclusive', 'setup-failed']),
})
export type ReproReceipt = z.infer<typeof ReproReceipt>
export type ReproVerdict = ReproReceipt['verdict']
export type FixVerdict = 'fixed' | 'still-failing' | 'inconclusive' | 'unproven'
export type ReproofOutcome = 'failed' | 'passed' | 'error'
export type Reproof = { withoutFix: ReproofOutcome; withFix: ReproofOutcome; at: string } | { skipped: string }

export interface StationOverrides {
  beads?: Partial<Pick<BeadsClient, 'show'>>
  readConfig?: (directory: string) => FactoryConfig
  appendEvent?: AppendEvent
  /** The process environment; a headless phase run (FACTORY_RUN) may act only on its own issue. */
  env?: NodeJS.ProcessEnv
}

export interface StationRun {
  session?: string
  input: unknown
  signal?: AbortSignal | undefined
  overrides?: StationOverrides
}

const field = (input: unknown, name: string): unknown => (isRecord(input) ? input[name] : undefined)

// Repro: the new test must fail on the unchanged HEAD, in a throwaway worktree, before any fix.
export async function runRepro(directory: string, { session = 'cli', input, signal, overrides = {} }: StationRun): Promise<string> {
  const beads = { show: readBeadsIssue, ...overrides.beads }
  const testFile = field(input, 'test')
  const expect = field(input, 'expect')
  if (expect !== undefined && (typeof expect !== 'string' || !expect || expect.length > 200)) throw new Error('expect must be a short string the failure output should contain.')
  const issue = await checkIssue(directory, field(input, 'issue'), ['planning', 'building'], beads)
  checkTestPath(directory, testFile)
  const source = testPath(directory, testFile)
  const config = (overrides.readConfig ?? readFactoryConfig)(directory)
  const testCommand = config.test
  if (!testCommand) throw new Error(`${config.path} has no test command.`)
  const base = git(directory, ['rev-parse', 'HEAD']).trim()
  const testBytes = readFileSync(source)
  // The worktree goes inside a fresh private folder: removing a temporary folder and reusing its name would let
  // another local user plant a symlink there first.
  const parent = mkdtempSync(join(tmpdir(), 'factory-repro-'))
  const worktree = join(parent, 'worktree')
  try {
    git(directory, ['worktree', 'add', '--detach', worktree, base])
  } catch (error) {
    rmSync(parent, { recursive: true, force: true })
    throw error
  }
  let setup: CommandResult | undefined
  let run: CommandResult | undefined
  try {
    const target = join(worktree, ...testFile.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(source, target)
    const options = { cwd: worktree, env: commandEnv(config.env), timeoutSeconds: config.timeoutSeconds, signal }
    if (config.setup) setup = await runCommand(config.setup, options)
    if (!setup || setup.exit === 0) run = await sandboxedRun(runCommand, config)(fill(testCommand, testFile), options)
  } finally {
    try {
      git(directory, ['worktree', 'remove', '--force', worktree])
    } catch {
      rmSync(worktree, { recursive: true, force: true })
    }
    rmSync(parent, { recursive: true, force: true })
  }
  const matched = expect === undefined || run?.output.includes(expect)
  const verdict: ReproVerdict = !run
    ? 'setup-failed'
    : run.timedOut || run.error || run.exit === null
      ? 'inconclusive'
      : run.exit === 0
        ? 'passes-on-base'
        : matched
          ? 'failing'
          : 'fails-differently'
  const receipt: ReproReceipt = {
    kind: 'factory-repro-v1', issue, base, test: testFile, testHash: hash(testBytes), command: fill(testCommand, testFile),
    ...(config.setup && setup ? { setup: { command: config.setup, exit: setup.exit, timedOut: setup.timedOut } } : {}),
    ...(expect !== undefined ? { expect } : {}),
    exit: run?.exit ?? null, timedOut: run?.timedOut ?? false, output: (run ?? setup)?.output ?? '', verdict,
  }
  writeJson(factoryStatePath(directory, `receipts/${issue}.repro.json`), receipt)
  recordStateWrite(directory, `receipts/${issue}.repro.json`)
  ;(overrides.appendEvent ?? appendFactoryEvent)(directory, { ts: new Date().toISOString(), issue, session, station: 'repro', base, test: testFile, verdict })
  const meaning: Record<ReproVerdict, string> = {
    failing: 'The test fails on the unchanged base, so it can prove a fix. Factory fix will rerun it against the candidate.',
    'passes-on-base': 'The test passes without any fix, so it does not reproduce the bug. Write a test that fails for the reported reason.',
    'fails-differently': `The test fails on the base, but the output does not contain "${expect}". Check that it fails for the reported reason.`,
    inconclusive: 'The run timed out or could not start; it proves nothing either way.',
    'setup-failed': 'The committed setup command failed in the clean worktree; fix the setup before reproducing.',
  }
  return `Repro ${verdict} for ${issue} at ${base.slice(0, 12)} with ${testFile}. ${meaning[verdict]}\n\nExit: ${receipt.exit ?? 'none'}${receipt.timedOut ? ' (timed out)' : ''}\n${receipt.output.slice(-1500)}`
}

function readReceipt(path: string, key: string): ReproReceipt {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error('The repro receipt is invalid.')
  }
  const parsed = ReproReceipt.safeParse(data)
  if (!parsed.success || parsed.data.issue !== key) throw new Error('The repro receipt is invalid.')
  return parsed.data
}

const outcomeOf = (run: CommandResult | undefined): ReproofOutcome =>
  !run || run.timedOut || run.error || run.exit === null ? 'error' : run.exit === 0 ? 'passed' : 'failed'

// Re-proves the final change: on the repro base plus only the test files the test must fail; with every change it must pass.
async function reproveFix(directory: string, receipt: ReproReceipt, config: FactoryConfig, command: string[], signal: AbortSignal | undefined): Promise<Reproof> {
  const listed = git(directory, ['--no-optional-locks', 'diff', '--name-only', '--no-renames', '-z', receipt.base]).split('\0')
  const untracked = git(directory, ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '-z']).split('\0')
  const changed = [...new Set([...listed, ...untracked].filter(Boolean))].filter((name) => name !== '.opencode/factory.json')
  if (!changed.some((name) => !isTestFile(name) && name !== receipt.test)) return { skipped: 'the change touches only test files' }
  const isTest = (name: string) => isTestFile(name) || name === receipt.test
  const parent = mkdtempSync(join(tmpdir(), 'factory-reproof-'))
  const worktree = join(parent, 'worktree')
  try {
    git(directory, ['worktree', 'add', '--detach', worktree, receipt.base])
  } catch {
    rmSync(parent, { recursive: true, force: true })
    return { withoutFix: 'error', withFix: 'error', at: new Date().toISOString() }
  }
  const overlay = (names: string[]) => {
    for (const name of names) {
      const from = join(directory, ...name.split('/'))
      const to = join(worktree, ...name.split('/'))
      if (existsSync(from) && lstatSync(from).isFile()) {
        mkdirSync(dirname(to), { recursive: true })
        copyFileSync(from, to)
      } else rmSync(to, { force: true })
    }
  }
  const attempt = async (): Promise<CommandResult | undefined> => {
    const options = { cwd: worktree, env: commandEnv(config.env), timeoutSeconds: config.timeoutSeconds, signal }
    if (config.setup) {
      const setup = await runCommand(config.setup, options)
      if (setup.exit !== 0) return undefined
    }
    return sandboxedRun(runCommand, config)(command, options)
  }
  try {
    overlay(changed.filter(isTest))
    const withoutFix = outcomeOf(await attempt())
    overlay(changed.filter((name) => !isTest(name)))
    const withFix = outcomeOf(await attempt())
    return { withoutFix, withFix, at: new Date().toISOString() }
  } catch {
    return { withoutFix: 'error', withFix: 'error', at: new Date().toISOString() }
  } finally {
    try {
      git(directory, ['worktree', 'remove', '--force', worktree])
    } catch {
      rmSync(worktree, { recursive: true, force: true })
    }
    rmSync(parent, { recursive: true, force: true })
  }
}

// Fix: the same test, unchanged since the repro, must now pass in the candidate checkout.
export async function runFix(directory: string, { session = 'cli', input, signal, overrides = {} }: StationRun): Promise<string> {
  const beads = { show: readBeadsIssue, ...overrides.beads }
  const issue = await checkIssue(directory, field(input, 'issue'), ['building', 'review'], beads)
  const receiptPath = factoryStatePath(directory, `receipts/${issue}.repro.json`)
  if (!existsSync(receiptPath)) throw new Error(`No repro receipt for ${issue}. Run factory-repro with a failing test first.`)
  const receipt = readReceipt(receiptPath, issue)
  if (receipt.verdict !== 'failing') throw new Error(`The repro receipt verdict is ${receipt.verdict}; only a failing repro can prove a fix.`)
  checkTestPath(directory, receipt.test)
  if (hash(readFileSync(testPath(directory, receipt.test))) !== receipt.testHash) {
    throw new Error(`${receipt.test} changed since the repro. A fix must not edit the proving test; rerun factory-repro if the test itself was wrong.`)
  }
  const config = (overrides.readConfig ?? readFactoryConfig)(directory)
  if (!config.test) throw new Error(`${config.path} has no test command.`)
  const command = fill(config.test, receipt.test)
  if (JSON.stringify(command) !== JSON.stringify(receipt.command)) throw new Error('The committed test command changed since the repro. Rerun factory-repro.')
  const candidate = git(directory, ['rev-parse', 'HEAD']).trim()
  const untracked = git(directory, ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).sort()
  const diff = hash(
    [git(directory, ['--no-optional-locks', 'diff', 'HEAD', '--binary']), ...untracked.map((name) => `${name}\0${hash(readFileSync(join(directory, name)))}`)].join('\0'),
  )
  const run = await sandboxedRun(runCommand, config)(command, { cwd: directory, env: commandEnv(config.env), timeoutSeconds: config.timeoutSeconds, signal })
  let verdict: FixVerdict = run.timedOut || run.error || run.exit === null ? 'inconclusive' : run.exit === 0 ? 'fixed' : 'still-failing'
  let reproof: Reproof | undefined
  if (verdict === 'fixed') {
    reproof = await reproveFix(directory, receipt, config, command, signal)
    if ('withoutFix' in reproof && reproof.withoutFix === 'passed') verdict = 'unproven'
  }
  const result = {
    kind: 'factory-fix-v1', issue, base: receipt.base, candidate, diffHash: diff, test: receipt.test, testHash: receipt.testHash,
    command, exit: run.exit, timedOut: run.timedOut, output: run.output, verdict, ...(reproof ? { reproof } : {}),
  }
  writeJson(factoryStatePath(directory, `receipts/${issue}.fix.json`), result)
  recordStateWrite(directory, `receipts/${issue}.fix.json`)
  ;(overrides.appendEvent ?? appendFactoryEvent)(directory, {
    ts: new Date().toISOString(), issue, session, station: 'fix', base: receipt.base, candidate, diffHash: diff, test: receipt.test, verdict,
  })
  const meaning: Record<FixVerdict, string> = {
    fixed: 'The proving test failed on the base and passes on the candidate. Review the diff next; rerun this check after any further change.',
    'still-failing': 'The proving test still fails on the candidate; the bug is not fixed.',
    inconclusive: 'The run timed out or could not start; it proves nothing either way.',
    unproven: 'The test still passes with the non-test changes reverted, so it does not cover the fix. Write a test that fails without the source change.',
  }
  const note = reproof ? ('skipped' in reproof ? ` Re-proof skipped: ${reproof.skipped}.` : ` Re-proof: without the fix ${reproof.withoutFix}, with it ${reproof.withFix}.`) : ''
  return `Fix check ${verdict} for ${issue}: ${receipt.test} on the working tree over ${candidate.slice(0, 12)}. ${meaning[verdict]}${note}\n\nExit: ${run.exit ?? 'none'}${run.timedOut ? ' (timed out)' : ''}\n${run.output.slice(-1500)}`
}
