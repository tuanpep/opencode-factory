import { spawn } from 'node:child_process'
import type { MergeMethod, ShipConfig } from './config.ts'
import { appendFactoryEvent } from './state.ts'
import { errorMessage, isRecord, type Clock } from './types.ts'
import { checkedOutBranches, revParse, runGit } from './worktree.ts'

// The ship step of epic automation: push the finished epic branch, open a pull request into the branch the epic
// started from, and turn on GitHub auto-merge so GitHub merges it once the base branch's requirements pass.
// Factory pushes only its own epic branch. It never pushes, merges into, or force-moves the base branch itself.

export type ShipStatus = 'open' | 'auto-merge' | 'waiting' | 'merged' | 'closed' | 'failed'
export type CheckState = 'none' | 'pending' | 'passing' | 'failing'

export interface ShipState {
  /** open: a person merges it; auto-merge: GitHub merges it when checks pass; waiting: it needs a person. */
  status: ShipStatus
  remote: string
  branch: string
  /** The branch the pull request merges into. */
  base: string
  /** The epic branch commit last pushed. */
  pushed?: string
  pr?: { number: number; url: string }
  /** The method auto-merge was turned on with. */
  autoMerge?: MergeMethod
  checks?: CheckState
  /** Why it waits or failed, in one or two sentences. */
  note?: string
  updatedAt: string
  mergedAt?: string
  mergeCommit?: string
}

export interface GhResult {
  exit: number | null
  stdout: string
  stderr: string
}

/** Runs `gh` with arguments, never through a shell. Tests pass a fake. */
export type Gh = (args: string[], options: { cwd: string }) => Promise<GhResult>

/** Runs `git` with arguments for the network steps (push, delete), with prompts off. Tests may pass a fake. */
export type GitNet = (args: string[], options: { cwd: string }) => Promise<GhResult>

function run(program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<GhResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let child
    try {
      child = spawn(program, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ exit: null, stdout: '', stderr: errorMessage(error) })
      return
    }
    let settled = false
    let grace: NodeJS.Timeout | undefined
    const finish = (result: GhResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(grace)
      resolve(result)
    }
    // SIGTERM first; a program that ignores it, or a helper that keeps the pipes open, is killed and left behind.
    const timer = setTimeout(() => {
      child.kill()
      grace = setTimeout(() => {
        child.kill('SIGKILL')
        child.stdout?.destroy()
        child.stderr?.destroy()
        finish({ exit: null, stdout, stderr: `${stderr}${program} ${args[0] ?? ''} timed out after ${Math.round(timeoutMs / 1000)}s.` })
      }, 5000)
      grace.unref?.()
    }, timeoutMs)
    child.stdout?.on('data', (chunk: Buffer) => (stdout = (stdout + chunk.toString('utf8')).slice(-200000)))
    child.stderr?.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString('utf8')).slice(-20000)))
    child.on('error', (error) => finish({ exit: null, stdout, stderr: `${stderr}${error.message}` }))
    child.on('close', (code) => finish({ exit: code, stdout, stderr }))
  })
}

const quiet = () => ({ ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1' })

export const realGh: Gh = (args, { cwd }) => run('gh', args, cwd, quiet(), 60000)
export const realGitNet: GitNet = (args, { cwd }) => run('git', args, cwd, quiet(), 300000)

export interface ShipInput {
  directory: string
  toplevel: string
  epic: string
  title: string
  branch: string
  baseRef: string
  /** The pull request body. */
  body: string
  config: ShipConfig
  previous?: ShipState | undefined
  gh?: Gh
  git?: GitNet
  now?: Clock
}

const SHA = /^[0-9a-f]{40}$/
const tail = (result: GhResult) => (result.stderr || result.stdout).trim().slice(-400)
export const shipDone = (ship: ShipState | undefined): boolean => ship?.status === 'merged' || ship?.status === 'closed'

function event(input: ShipInput, outcome: string, reason: string, extra: Record<string, unknown> = {}): void {
  appendFactoryEvent(input.directory, {
    at: (input.now ?? (() => new Date()))().toISOString(), issue: input.epic, session: 'auto', agent: 'factory-auto', source: 'ship', outcome,
    reason: reason.slice(0, 1000), ...extra,
  })
}

/**
 * Brings the epic's pull request one step forward and returns its new state: push the epic branch if it moved, open
 * the pull request if there is none, turn on auto-merge if the config asks and the gate allows, then read where it
 * stands. Every step is safe to repeat.
 */
export async function shipEpic(input: ShipInput): Promise<ShipState> {
  const gh = input.gh ?? realGh
  const git = input.git ?? realGitNet
  const now = input.now ?? (() => new Date())
  const { config, branch, toplevel } = input
  const previous = input.previous
  if (shipDone(previous)) return previous as ShipState
  const state: ShipState = { ...(previous ?? { status: 'open' }), remote: config.remote, branch, base: input.baseRef, updatedAt: now().toISOString() }
  const fail = (note: string, outcome = 'ship-failed'): ShipState => {
    if (state.note !== note) event(input, outcome, note, state.pr ? { url: state.pr.url } : {})
    return { ...state, status: outcome === 'ship-failed' ? 'failed' : 'waiting', note }
  }

  if (SHA.test(input.baseRef)) return fail(`The epic started from a detached HEAD (${input.baseRef.slice(0, 12)}), so there is no branch to open a pull request into. Open one from ${branch} yourself.`)
  const tip = revParse(toplevel, `refs/heads/${branch}`)
  if (!tip) return fail(`${branch} is missing, so there is nothing to push.`)

  if (state.pushed !== tip) {
    const push = await git(['push', '--porcelain', config.remote, `refs/heads/${branch}:refs/heads/${branch}`], { cwd: toplevel })
    if (push.exit !== 0) return fail(`git push ${config.remote} ${branch} failed: ${tail(push)}`)
    state.pushed = tip
    event(input, 'ship-pushed', `Pushed ${branch} to ${config.remote} at ${tip.slice(0, 12)}.`, { commit: tip })
  }

  if (!state.pr) {
    const found = await gh(['pr', 'list', '--head', branch, '--base', input.baseRef, '--state', 'open', '--json', 'number,url', '--limit', '1'], { cwd: toplevel })
    if (found.exit !== 0) return fail(`gh could not list pull requests: ${tail(found)}`)
    const existing = parseJson(found.stdout)
    const first = Array.isArray(existing) ? existing[0] : undefined
    if (isRecord(first) && typeof first.number === 'number' && typeof first.url === 'string') state.pr = { number: first.number, url: first.url }
    else {
      const args = ['pr', 'create', '--base', input.baseRef, '--head', branch, '--title', `${input.epic}: ${input.title}`.slice(0, 250), '--body', input.body]
      if (config.pr === 'draft') args.push('--draft')
      const created = await gh(args, { cwd: toplevel })
      const url = /https?:\/\/\S+\/pull\/(\d+)/.exec(created.stdout)
      if (created.exit !== 0 || !url) return fail(`gh pr create failed: ${tail(created)}`)
      state.pr = { number: Number(url[1]), url: url[0] }
      event(input, 'pr-opened', `Opened pull request #${state.pr.number} from ${branch} into ${input.baseRef}.`, { url: state.pr.url, pr: state.pr.number })
    }
  }

  if (config.autoMerge && !state.autoMerge) {
    if (config.requireChecks) {
      const gate = await requiresChecks(gh, toplevel, input.baseRef)
      if (!gate.required) {
        return fail(
          `Auto-merge stays off: ${gate.error ?? `${input.baseRef} requires no status checks, so GitHub would merge at once`}. Add a required check to ${input.baseRef}, set "requireChecks": false in the ship config, or merge #${state.pr.number} yourself.`,
          'ship-waiting',
        )
      }
    }
    const merge = await gh(['pr', 'merge', String(state.pr.number), '--auto', `--${config.autoMerge}`, '--match-head-commit', tip], { cwd: toplevel })
    if (merge.exit !== 0) return fail(`Auto-merge did not turn on for #${state.pr.number}: ${tail(merge)}`, 'ship-waiting')
    state.autoMerge = config.autoMerge
    state.note = undefined
    event(input, 'auto-merge-on', `Auto-merge (${config.autoMerge}) is on for #${state.pr.number}; GitHub merges it once ${input.baseRef}'s requirements pass.`, { url: state.pr.url, pr: state.pr.number })
  }

  return refreshShip({ ...input, previous: state })
}

/** Reads the pull request and records what changed. On merge, cleans up the epic branch if the config says so. */
export async function refreshShip(input: ShipInput): Promise<ShipState> {
  const gh = input.gh ?? realGh
  const git = input.git ?? realGitNet
  const now = input.now ?? (() => new Date())
  const previous = input.previous
  if (!previous?.pr || shipDone(previous)) return previous ?? { status: 'failed', remote: input.config.remote, branch: input.branch, base: input.baseRef, updatedAt: now().toISOString(), note: 'Nothing shipped yet.' }
  const state: ShipState = { ...previous, updatedAt: now().toISOString() }
  const view = await gh(['pr', 'view', String(previous.pr.number), '--json', 'state,mergedAt,mergeCommit,autoMergeRequest,statusCheckRollup,mergeable,url'], { cwd: input.toplevel })
  const data = view.exit === 0 ? parseJson(view.stdout) : undefined
  if (!isRecord(data)) {
    const note = `gh could not read #${previous.pr.number}: ${tail(view)}`
    return { ...state, note }
  }
  state.checks = checkState(data.statusCheckRollup)
  if (data.state === 'MERGED') {
    state.status = 'merged'
    state.note = undefined
    state.mergedAt = typeof data.mergedAt === 'string' ? data.mergedAt : state.updatedAt
    const commit = isRecord(data.mergeCommit) && typeof data.mergeCommit.oid === 'string' ? data.mergeCommit.oid : undefined
    if (commit) state.mergeCommit = commit
    event(input, 'pr-merged', `Pull request #${previous.pr.number} merged into ${previous.base}.`, { url: previous.pr.url, pr: previous.pr.number, ...(commit ? { commit } : {}) })
    if (input.config.deleteBranch) {
      await git(['push', input.config.remote, '--delete', previous.branch], { cwd: input.toplevel })
      if (!checkedOutBranches(input.toplevel).includes(previous.branch)) runGit(input.toplevel, ['branch', '-D', previous.branch])
    }
    return state
  }
  if (data.state === 'CLOSED') {
    state.status = 'closed'
    state.note = `Pull request #${previous.pr.number} was closed without merging.`
    event(input, 'pr-closed', state.note, { url: previous.pr.url, pr: previous.pr.number })
    return state
  }
  const autoOn = isRecord(data.autoMergeRequest)
  if (state.autoMerge && !autoOn) state.autoMerge = undefined
  const problems = [
    state.checks === 'failing' ? `checks fail (${failingChecks(data.statusCheckRollup).slice(0, 5).join(', ')})` : '',
    data.mergeable === 'CONFLICTING' ? `it conflicts with ${previous.base}` : '',
  ].filter(Boolean)
  if (problems.length) {
    state.status = 'waiting'
    const note = `#${previous.pr.number} cannot merge: ${problems.join('; ')}. Fix ${previous.branch}, then run factory auto ${input.epic} again.`
    if (note !== previous.note) event(input, 'ship-waiting', note, { url: previous.pr.url, pr: previous.pr.number })
    state.note = note
    return state
  }
  if (state.autoMerge) {
    state.status = 'auto-merge'
    state.note = undefined
  } else if (previous.status === 'waiting' && previous.note) state.status = 'waiting'
  else state.status = 'open'
  return state
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])

function checkResult(item: Record<string, unknown>): 'pending' | 'passing' | 'failing' {
  if (typeof item.state === 'string') return FAILED.has(item.state) ? 'failing' : item.state === 'SUCCESS' ? 'passing' : 'pending'
  if (item.status !== 'COMPLETED') return 'pending'
  return typeof item.conclusion === 'string' && FAILED.has(item.conclusion) ? 'failing' : 'passing'
}

/** The combined state of a pull request's checks, from `statusCheckRollup`. */
export function checkState(rollup: unknown): CheckState {
  const items = Array.isArray(rollup) ? rollup.filter(isRecord) : []
  if (!items.length) return 'none'
  const results = items.map(checkResult)
  return results.includes('failing') ? 'failing' : results.includes('pending') ? 'pending' : 'passing'
}

function failingChecks(rollup: unknown): string[] {
  return (Array.isArray(rollup) ? rollup.filter(isRecord) : [])
    .filter((item) => checkResult(item) === 'failing')
    .map((item) => String(item.name ?? item.context ?? 'check'))
}

/**
 * True when the base branch requires status checks, through a ruleset or classic branch protection. Without one,
 * `gh pr merge --auto` merges a clean pull request at once, so auto-merge would skip CI.
 */
export async function requiresChecks(gh: Gh, cwd: string, base: string): Promise<{ required: boolean; error?: string }> {
  const branch = encodeURIComponent(base)
  const rules = await gh(['api', `repos/{owner}/{repo}/rules/branches/${branch}`], { cwd })
  const ruleList = rules.exit === 0 ? parseJson(rules.stdout) : undefined
  if (Array.isArray(ruleList) && ruleList.some((rule) => isRecord(rule) && rule.type === 'required_status_checks')) return { required: true }
  const info = await gh(['api', `repos/{owner}/{repo}/branches/${branch}`], { cwd })
  const data = info.exit === 0 ? parseJson(info.stdout) : undefined
  if (!isRecord(data)) return { required: false, error: `gh could not read ${base}'s protection (${tail(rules.exit === 0 ? info : rules)})` }
  const checks = isRecord(data.protection) && isRecord(data.protection.required_status_checks) ? data.protection.required_status_checks : undefined
  const count = (value: unknown) => (Array.isArray(value) ? value.length : 0)
  return { required: Boolean(checks && (count(checks.contexts) + count(checks.checks)) > 0) }
}

/** One line on where the pull request stands. */
export function describeShip(ship: ShipState, epic = '<epic>'): string {
  const pr = ship.pr ? `#${ship.pr.number} ${ship.pr.url}` : `${ship.branch} (no pull request yet)`
  const checks = ship.checks && ship.checks !== 'none' ? `, checks ${ship.checks}` : ''
  switch (ship.status) {
    case 'merged':
      return `Shipped: ${pr} merged into ${ship.base}${ship.mergeCommit ? ` at ${ship.mergeCommit.slice(0, 12)}` : ''}.`
    case 'closed':
      return `Pull request ${pr} was closed without merging.`
    case 'auto-merge':
      return `Pull request ${pr} into ${ship.base}: auto-merge (${ship.autoMerge}) is on${checks}; GitHub merges it when ${ship.base}'s requirements pass.`
    case 'open':
      return `Pull request ${pr} into ${ship.base} is open${checks}; merge it when you are ready.`
    case 'waiting':
      return `Pull request ${pr} waits for you${checks}: ${ship.note ?? ''}`
    case 'failed':
      return `Shipping failed: ${ship.note ?? ''} Fix it, then run factory auto ${epic} again.`
  }
}
