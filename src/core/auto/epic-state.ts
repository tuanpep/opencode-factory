import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { NewChild, SwarmPlan } from '../beads.ts'
import { type FactoryConfig, type ShipConfig } from '../config.ts'
import { describeRunSlots, type RunSlots } from '../slots.ts'
import { isAbsolute } from '../git.ts'
import { writeJsonAtomic } from '../json.ts'
import { TRANSIENT_ERROR, type RunPhaseOptions } from '../runner.ts'
import { describeShip, type Gh, type GitNet, type ShipState } from '../ship.ts'
import { runCommand } from '../stations.ts'
import { factoryStatePath, readFactoryEvents } from '../state.ts'
import { sanitizeIssueText } from '../untrusted.ts'
import { tracker } from '../tracker.ts'
import { isTestFile } from '../worktree.ts'
import { errorCode, errorMessage, isRecord, type BeadsClient, type BeadsIssue, type Clock, type MaybePromise, type RunRecord } from '../types.ts'

export interface ChildState {
  issue: string
  title: string
  worktree: string
  branch: string
  /** The epic branch tip the child was cut from. */
  base: string
  slot: number
  claims: string[]
  /** Claims guarded paths, so it builds alone. */
  exclusive: boolean
  mergeAttempts: number
  startedAt: string
  merged?: string
  dropped?: string
  /** Why the child waits for a person; `factory auto <epic> --release <issue>` clears it. */
  hold?: string
  /** Only approval holds can be cleared by autoApprove. */
  holdKind?: HoldKind
  advisoryRun?: string
  /** First event log offset for this child after admission. */
  reviewHistoryStart?: number
  /** First offset after a review-budget release; prior blockers remain in the prompt history. */
  reviewBudgetStart?: number
  /** The commit a guard hold stopped (guarded paths, deleted tests, edits outside the claim). */
  guardHead?: string
  /** The commit a person allowed to merge past the guards; a later build is checked again. */
  releasedHead?: string
  /** The commit that merges without an independent review (`review: "risky"`). */
  reviewSkipped?: string | undefined
  /** The commit that passed the `verify` command (as JSON), and when. */
  verified?: { head: string; command: string; at: string } | undefined
  /** Failed `verify` checks in a row; the building `maxAttempts` bounds them. */
  verifyFailures?: number | undefined
  /** Before releasedHead: a person allowed its guarded changes. Honoured for the current build only. */
  released?: boolean
  /** A person released an injection-suspect hold; the scheduler does not hold this child for it again. */
  injectionReleased?: boolean
  /** Times full auto put it back to building after it left for planning, triage, or intake. */
  autoReturns?: number
  /** A planning session this child is waiting for or running (autoApprove only). */
  planning?: Planning | undefined
  /** The plan its own planning session wrote. It replaces the plan generated from the issue text. */
  plan?: string | undefined
  /** Replans asked for by a builder or reviewer that Factory ran itself. One; a release allows the next. */
  replans?: number
  /** A person released a hold for a missing description; the scheduler does not hold this child for it again. */
  textReleased?: boolean
  /** The hold came from a passing failure (Beads busy, a git lock, a setup download): Factory retries it itself. */
  holdRetry?: boolean
  /** When the current hold began. */
  heldAt?: string
  /** Retryable holds Factory has cleared by itself for this child. */
  holdRetries?: number
}

export type HoldKind = 'approval' | 'failure' | 'review-budget'
export const NO_DESCRIPTION_HOLD = 'no description:'

export interface Planning {
  /** The first plan of a child whose issue text is too thin to build from; it is not a replan. */
  first?: boolean
  /** Why planning runs: what the builder or reviewer reported, or what the issue text is missing. */
  reason: string
  /** The last reviewer's blockers, if a review had rejected the change. */
  blocking?: unknown
  /** The plan that proved wrong. */
  previous?: string | undefined
}

export interface AutoState {
  epic: string
  title: string
  branch: string
  /** The commit and branch the epic branch started from. */
  base: string
  baseRef: string
  approvedBy: string
  approvedAt: string
  status: 'running' | 'finished'
  integration: string
  integrationTip?: string
  /** Retained worktrees needing operator inspection, independent of delivery status. */
  cleanupDebt?: Record<string, string>
  /** Child IDs admitted to the plan, including config-approved additions and ship fixes. */
  planned: string[]
  /** Approved material scope per child (including any still queued), and shared epic/config scope. */
  approvedScopes?: Record<string, string> | undefined
  approvedEpicScope?: string | undefined
  approvedShipping?: string
  children: Record<string, ChildState>
  /** The pull request Factory opened for the finished epic, when the committed config ships it. */
  ship?: ShipState
  /** Hard-guard files a person released into the epic branch: path to the blob ids (or "deleted") that were released. */
  hardReleased?: Record<string, string[]>
  /** The serial merge queue's checked commit, not yet acknowledged in epic state. */
  mergeIntent?: MergeIntent
  /** The fix round in progress: the child that fixes the pull request, and for a conflict the base commit it merges. */
  shipFix?: ShipFix
  /** A create call may have happened. Only an ID received from that call may be confirmed. */
  shipFixIntent?: ShipFixIntent
}

export interface MergeIntent {
  issue: string
  oldTip: string
  newTip: string
  childHead: string
  released: [path: string, blob: string][]
  config: string
  approval?: string
  epicScope?: string
  childScope?: string
}

export function issueApprovalScope(issue: BeadsIssue): string {
  const dependencies = Array.isArray(issue.dependencies) ? issue.dependencies : Array.isArray(issue.deps) ? issue.deps : []
  return JSON.stringify([issue.title ?? '', issue.description ?? '', dependencies.flatMap((dep: unknown) => {
    if (typeof dep === 'string') return [JSON.stringify([dep, 'blocks'])]
    if (!isRecord(dep)) return []
    const id = dep.depends_on_id ?? dep.id
    return typeof id === 'string' ? [JSON.stringify([id, dep.dependency_type ?? dep.type ?? 'blocks'])] : []
  }).sort()])
}

// Keep the v0.19.0 approval fingerprint when the new budget has its default value.
function approvalPolicy(config: FactoryConfig) {
  const { maxReviewRounds, ...legacy } = config
  return maxReviewRounds === 2 ? legacy : config
}

export function matchesShippingPolicy(approved: string | undefined, config: FactoryConfig): boolean {
  return approved === JSON.stringify(config) || approved === JSON.stringify(approvalPolicy(config))
}

export const epicApprovalScope = (issue: BeadsIssue, config: FactoryConfig, base: string, baseRef: string): string =>
  JSON.stringify([issueApprovalScope(issue), approvalPolicy(config), base, baseRef])

export function noteCleanupDebt(state: AutoState, path: string, error: unknown, log: Log): void {
  const message = errorMessage(error)
  if (state.cleanupDebt?.[path] === message) return
  state.cleanupDebt = { ...state.cleanupDebt, [path]: message }
  log(`Cleanup pending at ${path}: ${message}`)
}

export interface ShipFix {
  issue: string
  kind: 'checks' | 'conflict' | 'base-check' | 'review'
  round: number
  /** The pull request's base branch, fetched; a conflict fix starts with it merged into the child's worktree. */
  baseCommit?: string
}

export interface ShipFixIntent extends Omit<ShipFix, 'issue'> {
  operation: string
  pushed: string
  pr: NonNullable<ShipState['pr']>
  input: NewChild
  /** Present only after a direct response from the create call was saved. Never inferred from issue text. */
  receipt?: string
  reviewThreads?: string[]
  note: string
}

/** What bringing the epic branch up to date with the pull request's base found. */
export type BaseSync =
  | { kind: 'current'; base: string; tip: string }
  | { kind: 'merged'; base: string; commit: string }
  | { kind: 'conflict'; base: string; files: string[] }
  | { kind: 'check-failed'; base: string; output: string }
  | { kind: 'skipped'; reason: string }

export interface AutoBeads extends BeadsClient {
  children(directory: string, epic: string): MaybePromise<BeadsIssue[]>
  ready(directory: string, epic: string): MaybePromise<BeadsIssue[]>
  claimAs(directory: string, key: string, actor: string): MaybePromise<void>
  swarm(directory: string, epic: string): MaybePromise<SwarmPlan>
  /** Many issues in one read, for the board. Optional: without it, callers fall back to show per issue. */
  showMany?(directory: string, keys: string[]): MaybePromise<Map<string, BeadsIssue>>
  /** Every issue, closed included, for the open-epic queue. */
  list?(directory: string): MaybePromise<BeadsIssue[]>
  reopen(directory: string, key: string, reason: string): MaybePromise<void>
  /** Creates a task under the epic and returns its id: the child a ship fix round builds. Without it, rounds wait for a person. */
  create?(directory: string, input: NewChild): MaybePromise<string>
  /** Whether a merged epic is fully recorded, for a tracker whose epic can stay open for other work. */
  shipped?(directory: string, epic: string): MaybePromise<boolean>
}

/** Whether the tracker has recorded that the epic's pull request merged. */
export const epicShipped = async (beads: AutoBeads, directory: string, epic: string): Promise<boolean> =>
  beads.shipped ? beads.shipped(directory, epic) : (await beads.show(directory, epic)).status === 'closed'

/** The configured tracker, Beads or Linear. */
export const realAutoBeads: AutoBeads = tracker

export type Log = (line: string) => void
export type PhaseRunner = (directory: string, issue: string, options: RunPhaseOptions) => Promise<RunRecord>

export interface AutoDeps {
  beads?: AutoBeads
  config?: FactoryConfig
  runPhase?: PhaseRunner
  runCommand?: typeof runCommand
  now?: Clock
  log?: Log
  /** `gh` for the ship step; tests pass a fake. */
  gh?: Gh
  /** `git` for push and branch delete in the ship step; tests may pass a fake. */
  gitNet?: GitNet
  /** The machine's run slots, shared with every other Factory process; tests pass their own pool. */
  slots?: RunSlots
  /** Wait before retrying a failed Beads read at startup, doubled each try; tests pass a few milliseconds. */
  readRetryMs?: number
  /** The commit a new epic branches from, instead of HEAD. over9 passes the fetched base. */
  startAt?: string
}

export const AUTO_AGENT = 'factory-auto'
/** Failed scheduler passes in a row, with nothing running, before the run gives up and waits for a person. */
export const MAX_TICK_FAILURES = 8
/** Retryable holds Factory clears by itself per child, waiting 1, 2, then 4 minutes, before a person must look. */
export const MAX_HOLD_RETRIES = 3
const HOLD_RETRY_BASE_MS = 60_000
/** The wait after `failures` failed scheduler passes in a row: the interval doubling, at most 5 minutes. */
export const tickBackoffSeconds = (intervalSeconds: number, failures: number): number =>
  failures <= 0 ? intervalSeconds : Math.min(intervalSeconds * 2 ** (failures - 1), 300)
/** Seconds a tracker asked Factory to wait, when the error is its rate limit. That is a wait, not a failure. */
export const rateLimitWait = (error: unknown): number | undefined =>
  error instanceof Error && 'retryAfterSeconds' in error && typeof error.retryAfterSeconds === 'number' ? error.retryAfterSeconds : undefined
/**
 * How much longer to wait between passes over a Linear plan when only running agents can change anything. A finished
 * agent wakes the scheduler at once, so this delays only edits made in Linear. Linear limits requests per hour.
 */
export const LINEAR_QUIET_FACTOR = 4
export const autoActor = { session: 'auto', agent: AUTO_AGENT }

// ---- state ------------------------------------------------------------------------------------------------------

const statePath = (directory: string, epic: string) => factoryStatePath(directory, `auto/${epic}.json`)

export function readAutoState(directory: string, epic: string): AutoState | undefined {
  const path = statePath(directory, epic)
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as AutoState
  } catch {
    throw new Error(`${path} is not valid JSON; fix or remove it.`)
  }
}

export function saveAutoState(directory: string, state: AutoState): void {
  writeJsonAtomic(statePath(directory, state.epic), state)
}

export function readAutoStates(directory: string): AutoState[] {
  let dir: string
  try {
    dir = factoryStatePath(directory, 'auto')
  } catch {
    return []
  }
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(join(dir, name), 'utf8')) as AutoState]
      } catch {
        return []
      }
    })
}

/** Issues an unfinished epic run owns; the plain daemon leaves them alone. */
export function autoManagedIssues(directory: string): Set<string> {
  const ids = new Set<string>()
  for (const state of readAutoStates(directory)) {
    if (state.status === 'finished') continue
    for (const child of Object.values(state.children)) if (!child.merged && !child.dropped) ids.add(child.issue)
  }
  return ids
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

// One automation process per epic.
export function lockEpic(directory: string, epic: string): () => void {
  const path = factoryStatePath(directory, `auto/${epic}.lock`)
  mkdirSync(dirname(path), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' })
      return () => rmSync(path, { force: true })
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error
      // Only one contender may inspect and unlink a dead owner's lock. Never reclaim the recovery guard blindly.
      const recovery = `${path}.recovery`
      try {
        writeFileSync(recovery, String(process.pid), { flag: 'wx' })
      } catch (failure) {
        if (errorCode(failure) !== 'EEXIST') throw failure
        throw new Error(`Lock recovery for ${epic} is busy. Inspect ${recovery} if this persists.`)
      }
      try {
        if (!existsSync(path)) continue
        const pid = Number(readFileSync(path, 'utf8'))
        if (!Number.isInteger(pid) || pid <= 0 || processAlive(pid)) throw new Error(`Factory auto is already running for ${epic} (process ${pid}).`)
        rmSync(path, { force: true })
      } finally {
        rmSync(recovery, { force: true })
      }
    }
  }
  throw new Error(`Could not lock ${epic} for automation.`)
}

// ---- plan -------------------------------------------------------------------------------------------------------

/** `none`, `(none)`, or `(none; process task)`: an explicit statement that the issue claims no paths. */
const NO_CLAIM = /^\s*\(?\s*none\b/i

/** Paths a child issue claims, from `Files:` (or `Paths:`) lines, inline or as a bullet list after the label. */
export function parseClaims(text: unknown): string[] {
  if (typeof text !== 'string') return []
  const lines = text.split(/\r?\n/)
  const claims: string[] = []
  const clean = (value: string) => value.trim().replace(/^[`'"]+|[`'",;]+$/g, '').replace(/\\/g, '/').replace(/^\.\//, '')
  for (let index = 0; index < lines.length; index++) {
    const match = /^\s*(?:[-*•]\s*)?\**(?:files|paths)\**\s*:\**\s*(.*)$/i.exec(lines[index] ?? '')
    if (!match) continue
    // `Files: (none; process task)` says the issue claims nothing.
    if (NO_CLAIM.test(match[1] ?? '')) continue
    const inline = (match[1] ?? '').split(/[,\s]+/).map(clean).filter(Boolean)
    claims.push(...inline)
    if (inline.length) continue
    for (let next = index + 1; next < lines.length; next++) {
      const bullet = /^\s*[-*•]\s+(.+)$/.exec(lines[next] ?? '')
      if (!bullet) break
      if (NO_CLAIM.test(bullet[1] ?? '')) continue
      claims.push(clean((bullet[1] ?? '').split(/\s+/)[0] ?? ''))
    }
  }
  return [...new Set(claims.filter((claim) => claim && !claim.split('/').includes('..') && !isAbsolute(claim)))]
}

/**
 * What an issue is missing for an unattended build. Epic children have no planning phase, so this text is the plan.
 * Plain text rules that only warn: they read English headings and can be wrong either way.
 */
export function issueGaps(issue: BeadsIssue): string[] {
  const text = (typeof issue.description === 'string' ? issue.description : '').replace(/```[\s\S]*?(?:```|$)/g, '').replace(/`[^`\n]*`|https?:\/\/\S+/g, '')
  if (!text.trim()) return ['no description']
  const claims = parseClaims(issue.description)
  const claimsNothing = /^\s*(?:[-*•]\s*)?\**(?:files|paths)\**\s*:/im.test(text)
  const open = text.split('\n').some((line) => /\bTBD\b|\?{2,}|\?["')*_]*\s*$|\bto be decided\b|\bneeds? (?:a )?decision\b|\bnot decided\b/i.test(line))
  return [
    /\bacceptance\b|\bdone when\b|\bdefinition of done\b|\bsuccess criteria\b|\bexpected (?:behaviou?r|result|output)\b|^\s*[-*] \[[ x]\]/im.test(text) ? '' : 'no acceptance criteria',
    claims.length || claimsNothing ? '' : 'no Files: claim',
    /\btest(?:s|ed|ing)?\b|\bverif|\bprov(?:e|es|ing)\b/i.test(text) || claims.some(isTestFile) ? '' : 'no proving test',
    open ? 'an open question' : '',
  ].filter(Boolean)
}

/** Nothing to plan from: under autoApprove such a child waits for a person before any agent runs. */
export const lacksDescription = (issue: BeadsIssue): boolean => !sanitizeIssueText(typeof issue.description === 'string' ? issue.description : '').text.trim()

/** The gaps that get a child a planning session before its first build under autoApprove. A missing claim does not. */
export const planFirstGaps = (issue: BeadsIssue): string[] => issueGaps(issue).filter((gap) => gap !== 'no Files: claim')

export const isWorkItem = (issue: BeadsIssue) => issue.issue_type !== 'epic'

export interface Blocker {
  id: string
  title: string
  status: string
}

/** Open issues that block this one through a Beads `blocks` dependency, as `br show --json` lists them. */
export function openBlockers(issue: BeadsIssue | undefined): Blocker[] {
  const deps: unknown[] = Array.isArray(issue?.dependencies) ? issue.dependencies : []
  const blockers: Blocker[] = []
  for (const dep of deps) {
    if (!dep || typeof dep !== 'object') continue
    const item = dep as Record<string, unknown>
    if ((item.dependency_type ?? item.type) !== 'blocks') continue
    const id = typeof item.depends_on_id === 'string' ? item.depends_on_id : item.id
    if (typeof id !== 'string' || id === issue?.id) continue
    const status = typeof item.status === 'string' ? item.status : 'unknown'
    if (status === 'closed') continue
    blockers.push({ id, title: typeof item.title === 'string' ? item.title : '', status })
  }
  return blockers
}

export const describeBlockers = (issue: string, blockers: Blocker[]): string =>
  `${issue} is blocked by ${blockers.map((blocker) => `${blocker.id} (${blocker.status}${blocker.title ? `: ${blocker.title}` : ''})`).join(', ')}. Finish ${blockers.length === 1 ? 'it' : 'them'} first, or remove the dependency with br dep remove ${issue} ${blockers[0]?.id ?? '<blocker>'}.`

/** A missing program: the shell's exit 127, or a spawn that found no executable. */
export const commandNotFound = (result: { exit: number | null; error?: string | undefined }): boolean =>
  result.exit === 127 || /\bENOENT\b/.test(result.error ?? '')

/** Retries a Beads read that may fail for a moment (a busy or locked database), as the scheduler does during a run. */
export async function retryRead<T>(read: () => MaybePromise<T>, delayMs: number, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read()
    } catch (error) {
      if (attempt >= attempts) throw error
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt))
    }
  }
}

/** Why `integrate` without `setup` fails: the merge check runs in a worktree with nothing installed. */
export function setupWarning(config: Pick<FactoryConfig, 'path' | 'integrate'>, integration: string): string {
  return `${config.path} sets integrate (${config.integrate?.join(' ')}) but no setup. The merge check runs in ${integration}, a fresh worktree with no installed dependencies, so a check that needs them fails. Add "setup", for example ["npm", "ci"] or ["bun", "install"], and commit it.`
}

/** What approving the plan lets Factory do once every child lands, in the plan text the person approves. */
export function shipPromise(ship: ShipConfig, branch: string, base: string): string {
  const pr = `When every child lands, it merges the latest ${base} into ${branch} (only when the result passes the integrate check), pushes ${branch} to ${ship.remote}, and opens a ${ship.pr === 'draft' ? 'draft ' : ''}pull request into ${base}`
  if (!ship.autoMerge) return `${pr}; you merge it. It never pushes ${base} and never touches your current branch.`
  const gate = ship.requireChecks ? `, but only if ${base} requires status checks` : ''
  return `${pr}, and turns on GitHub auto-merge (${ship.autoMerge})${gate}: GitHub merges it once ${base}'s requirements pass. It never pushes ${base} itself and never touches your current branch.`
}

export interface Runtime {
  /** The one in-memory copy of the epic's state; every change saves it whole. */
  state: AutoState
  directory: string
  toplevel: string
  epic: string
  config: FactoryConfig
  currentConfig?: () => FactoryConfig
  beads: AutoBeads
  runPhase: PhaseRunner
  runCommand: typeof runCommand
  now: Clock
  log: Log
  running: Map<string, Promise<void>>
  queue: string[]
  merging: Promise<void> | undefined
  noted: Set<string>
  wake: () => void
  slots: RunSlots
  /** Set by a pass that had work to start but no free machine slot; the epic keeps polling instead of stopping. */
  slotWait: boolean
  /** Set by a pass that has a run or a hold waiting out a retry backoff; the epic keeps polling for it. */
  retryWait: boolean
}

// A machine slot for one phase run. Another epic, the daemon, or a manual run may hold them all; then this epic waits.
export function takeSlot(rt: Runtime, issue: string, phase: string): (() => void) | undefined {
  const release = rt.slots.tryAcquire(`${rt.epic}/${issue} ${phase}`)
  if (release) {
    rt.noted.delete('slots-wait')
    return release
  }
  rt.slotWait = true
  note(rt, 'slots-wait', `${issue} waits for a run slot. ${describeRunSlots(rt.slots)}`)
  return undefined
}

export function note(rt: Runtime, key: string, line: string): void {
  if (rt.noted.has(key)) return
  rt.noted.add(key)
  rt.log(line)
}

export const save = (rt: Runtime) => saveAutoState(rt.directory, rt.state)

// `retry` asks for a retry when the cause looks passing; any other failure still waits for a person.
export function hold(rt: Runtime, child: ChildState, reason: string, kind: HoldKind = 'failure', { retry = false }: { retry?: boolean } = {}): void {
  if (child.hold === reason) return
  child.hold = reason
  child.holdKind = kind
  child.heldAt = rt.now().toISOString()
  child.holdRetry = retry && isPassingFailure(reason) && (child.holdRetries ?? 0) < MAX_HOLD_RETRIES ? true : undefined
  // A hold Factory will retry keeps the epic polling, so the run does not end as if it waited for a person.
  if (child.holdRetry) rt.retryWait = true
  save(rt)
  rt.log(child.holdRetry ? `${child.issue} paused, Factory retries it: ${reason}` : `${child.issue} waits for you: ${reason}`)
}

// Failures that pass on their own: a busy or locked Beads store, a git lock left for a moment, the network.
const PASSING_FAILURE = /Beads command failed|another Factory process holds|index\.lock|cannot lock ref|unable to create '[^']*\.lock'|timed out/i

/** True when a hold's cause is worth retrying without a person. */
export const isPassingFailure = (text: string): boolean => TRANSIENT_ERROR.test(text) || PASSING_FAILURE.test(text)

export function clearHold(child: ChildState): void {
  child.hold = undefined
  child.holdKind = undefined
  child.advisoryRun = undefined
  child.holdRetry = undefined
  child.heldAt = undefined
}

/** A retryable hold whose backoff has passed is cleared; one still waiting keeps the epic polling. */
export function retryHold(rt: Runtime, child: ChildState): void {
  if (!child.hold || !child.holdRetry) return
  const retries = child.holdRetries ?? 0
  const wait = HOLD_RETRY_BASE_MS * 2 ** retries
  const since = Date.parse(child.heldAt ?? '')
  if (Number.isFinite(since) && rt.now().getTime() - since < wait) {
    rt.retryWait = true
    return
  }
  rt.log(`${child.issue}: retrying (${retries + 1}/${MAX_HOLD_RETRIES}) after: ${child.hold.split('\n')[0]?.slice(0, 200)}`)
  child.holdRetries = retries + 1
  clearHold(child)
  save(rt)
}

// Holds written before holdKind existed carry only their text.
const APPROVAL_HOLD = /needs your decision|changes guarded paths|changes files outside its claim|deletes tests|^moved to (?:planning|triage|intake)/

/** A hold autoApprove decides by itself: an approval, a guard, or a child that left building. */
export function isApprovalHold(child: ChildState): boolean {
  if (!child.hold) return false
  return child.holdKind ? child.holdKind === 'approval' : APPROVAL_HOLD.test(child.hold)
}


export function describeEpicShip(ship: NonNullable<AutoState['ship']>, epic: string): string {
  const text = describeShip(ship, epic)
  if (ship.status !== 'merged' || ship.closePending === false) return text
  return ship.closePending
    ? `${text}\nBeads closure pending for ${epic}. Run factory auto ${epic} again to reconcile it.`
    : `${text}\nBeads closure was not recorded for this historical merge. If ${epic} is open, decide whether to close it manually.`
}

export function describeAuto(state: AutoState, finished = state.status === 'finished', blockers: Blocker[] = []): string {
  const children = Object.values(state.children)
  const merged = children.filter((child) => child.merged)
  const held = children.filter((child) => child.hold && !child.merged && !child.dropped)
  const lines = [`Epic ${state.epic} → ${state.branch} (from ${state.baseRef} at ${state.base.slice(0, 12)}): ${merged.length} merged, ${held.length} waiting for you, ${children.length} started.`]
  for (const child of children) {
    const status = child.merged ? `merged ${child.merged.slice(0, 12)}` : child.dropped ? child.dropped : child.hold ? `waits: ${child.hold}` : 'in progress'
    lines.push(`  ${child.issue}  ${child.title}  — ${status}`)
  }
  for (const [path, reason] of Object.entries(state.cleanupDebt ?? {})) lines.push(`  Cleanup pending at ${path}: ${reason}`)
  lines.push(
    finished && state.ship
      ? describeEpicShip(state.ship, state.epic)
      : finished
      ? `Every child landed. Review ${state.branch}, then merge it into ${state.baseRef} yourself; Factory does not push or touch ${state.baseRef}.`
      : held.length
        ? `Resolve what waits, then run factory auto ${state.epic} again to continue.`
        : blockers.length
        ? `Nothing can start: ${describeBlockers(state.epic, blockers)} Then run factory auto ${state.epic} again.`
        : `Run factory auto ${state.epic} again to continue.`,
  )
  return lines.join('\n')
}

export const releasesPath = (directory: string, epic: string) => factoryStatePath(directory, `auto/${epic}.releases`)

// Releases are requests the running automation applies to its own state, so a release from another terminal never
// races the scheduler's writes.
export function applyReleases(rt: Runtime): void {
  const dir = releasesPath(rt.directory, rt.epic)
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const child = rt.state.children[name]
    if (child) {
      if (child.holdKind === 'review-budget') {
        child.reviewBudgetStart = readFactoryEvents(rt.directory).length
      } else {
        // Releasing a guard hold lets that exact commit merge; other releases only retry the held work.
        if (child.hold && child.guardHead) child.releasedHead = child.guardHead
        if (child.hold?.startsWith('injection suspect:')) child.injectionReleased = true
        if (child.hold?.startsWith(NO_DESCRIPTION_HOLD)) child.textReleased = true
        if (child.hold) {
          child.holdRetries = 0
          child.mergeAttempts = 0
          child.verifyFailures = undefined
        }
      }
      clearHold(child)
      rt.noted.clear()
      // Persist the release before consuming its request; a replay cannot refill the cleared review hold.
      save(rt)
      rt.log(`${name} released by a person.`)
    }
    rmSync(join(dir, name), { force: true })
  }
}

/** CLI form for clearing a held child under epic automation. */
export const autoReleaseCommand = (epic: string, issue: string): string => `factory auto ${epic} --release ${issue}`
