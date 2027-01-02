import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { formatCost } from './activity.ts'
import { CONFIG_APPROVER, autoStopped, continueEpicAutoAfterBuild, describeAuto, previewEpic, readAutoState, realAutoBeads, runAuto, startEpic, unapprovedEpicChildren, type AutoDeps, type AutoState } from './auto.ts'
import { issueGaps, rateLimitWait } from './auto/epic-state.ts'
import { DOC_FILE } from './auto/guards.ts'
import { isIssueID } from './beads.ts'
import { readFactoryConfig, type FactoryConfig } from './config.ts'
import { collectOpenEpics } from './monitor.ts'
import { readRuns } from './runner.ts'
import { realGitNet, shipDone } from './ship.ts'
import { factoryStatePath, readFactoryEvents } from './state.ts'
import { errorMessage } from './types.ts'
import { isTestFile, mustGit, revParse, runGit } from './worktree.ts'

// Over9: an unattended run over a queue of planned epics. It drives the epic automation in auto.ts one epic at a time,
// under the committed autoApprove, and adds what a night without a person needs: a held or blocked epic never stops
// the others, pull requests are read again while other epics build, each new epic starts from the latest base, no new
// work starts past the deadline, and a report says what landed and what waits. It approves nothing auto.ts would not:
// hard guards, injection suspects, and exhausted attempts stay held for the morning.

export const DEFAULT_OVER9_HOURS = 9
/** Tries in a row without a newly landed child before an epic that keeps failing is left for the morning. */
export const MAX_OVER9_STALLS = 5
const BASE_REF = 'refs/factory/over9-base'

/**
 * done: nothing left for Factory tonight. held: a child waits for a person. blocked: it cannot start (or was stopped).
 * waiting: GitHub has the pull request. retry: a failure that may pass. queued: not reached.
 */
export type Over9Status = 'done' | 'held' | 'blocked' | 'waiting' | 'retry' | 'queued'

export interface Over9Result {
  epic: string
  status: Over9Status
  detail: string
}

export interface Over9Options extends AutoDeps {
  /** The queue, in order. Without it, every open epic with open children (or one already started), by priority. */
  epics?: string[]
  hours?: number
  intervalSeconds?: number
  /** Wait between passes while a pull request or a retry is all that is left. */
  pollSeconds?: number
  signal?: AbortSignal
}

export interface Over9Plan {
  epics: string[]
  text: string
}

function assertUnattended(config: FactoryConfig): void {
  if (!config.autoApprove) throw new Error(`over9 runs with no person to ask, so ${config.path} must delegate approvals. Set "autoApprove": true and commit it.`)
}

// Shipped epics leave the local branch behind the remote. Starting each new epic from the fetched base gives it the
// work its blockers just shipped, without touching the checkout.
async function latestBase(directory: string, config: FactoryConfig, git = realGitNet): Promise<string | undefined> {
  if (!config.ship) return undefined
  const toplevel = mustGit(directory, ['rev-parse', '--show-toplevel']).trim()
  const branch = runGit(toplevel, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim()
  if (!branch) throw new Error('over9 ships pull requests into the current branch, and HEAD is detached. Check out the base branch first.')
  const { remote } = config.ship
  const fetch = await git(['fetch', '--no-tags', remote, `+refs/heads/${branch}:${BASE_REF}`], { cwd: toplevel })
  const base = fetch.exit === 0 ? revParse(toplevel, BASE_REF) : undefined
  if (!base) throw new Error(`git fetch ${remote} ${branch} failed: ${(fetch.stderr || fetch.stdout).trim().slice(-300)}`)
  // A local-only commit would be missing from every epic, or would diverge once the first pull request merges.
  if (!runGit(toplevel, ['merge-base', '--is-ancestor', 'HEAD', base]).ok) {
    throw new Error(`${branch} has commits that ${remote}/${branch} does not. Push them first, so every epic starts from the same base.`)
  }
  return base
}

/** The queue and each epic's plan, and every problem worth knowing before leaving. Starts nothing. */
export async function planOver9(directory: string, options: Over9Options = {}): Promise<Over9Plan> {
  const { epics: asked, hours: _hours, intervalSeconds: _interval, pollSeconds: _poll, signal: _signal, ...deps } = options
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  assertUnattended(config)
  const startAt = await latestBase(directory, config, deps.gitNet)
  const beads = deps.beads ?? realAutoBeads
  const lines: string[] = []
  let epics = [...new Set(asked ?? [])]
  for (const epic of epics) if (!isIssueID(epic)) throw new Error(`${epic} is not a Beads epic ID.`)
  if (!epics.length) {
    epics = (await collectOpenEpics(directory, { beads }))
      .filter((epic) => (epic.status === 'open' || epic.status === 'in_progress') && (epic.openChildren > 0 || epic.started))
      .map((epic) => epic.id)
    const loose = ((await beads.list?.(directory)) ?? []).filter((issue) => issue.issue_type !== 'epic' && !issue.parent && (issue.status === 'open' || issue.status === 'in_progress'))
    if (loose.length) lines.push(`Not built, because they belong to no epic: ${loose.slice(0, 20).map((issue) => issue.id).join(', ')}${loose.length > 20 ? `, and ${loose.length - 20} more` : ''}.`, '')
  }
  if (!epics.length) throw new Error(['over9 found no open epic with open children.', ...lines].join('\n').trim())
  lines.unshift(`over9 queue: ${epics.join(', ')}`, '')
  for (const epic of epics) {
    const state = readAutoState(directory, epic)
    if (state?.status === 'finished') {
      lines.push(describeAuto(state), '')
      continue
    }
    const preview = await previewEpic(directory, epic, { ...deps, ...(startAt ? { startAt } : {}) })
    lines.push(preview.text, '')
    const gaps = preview.children.filter((child) => !state?.children[child.id]).map((child) => ({ child, missing: issueGaps(child) })).filter(({ missing }) => missing.length)
    if (gaps.length) {
      lines.push('Improve before an unattended run. A child without a description waits for you; one without acceptance criteria or a proving test, or with an open question, is planned first; a missing Files: claim is only a warning:',
        ...gaps.map(({ child, missing }) => `  ${child.id}  ${child.title ?? ''}: ${missing.join(', ')}`), '')
    }
  }
  return { epics, text: lines.join('\n').trimEnd() }
}

const landed = (state: AutoState | undefined): number => Object.values(state?.children ?? {}).filter((child) => child.merged || child.dropped).length

function classify(state: AutoState, config: FactoryConfig, text: string): Omit<Over9Result, 'epic'> {
  if (state.status === 'finished') {
    const { ship } = state
    if (!config.ship || (shipDone(ship) && !ship?.closePending)) return { status: 'done', detail: text }
    if (ship?.status === 'auto-merge') return { status: 'waiting', detail: text }
    if (ship?.status === 'open' && !config.ship.autoMerge) return { status: 'done', detail: text }
    return { status: 'retry', detail: text }
  }
  const pending = Object.values(state.children).filter((child) => !child.merged && !child.dropped)
  return { status: pending.length > 0 && pending.every((child) => child.hold) ? 'held' : 'retry', detail: text }
}

async function advanceEpic(directory: string, epic: string, options: AutoDeps & { signal: AbortSignal; intervalSeconds: number }): Promise<Omit<Over9Result, 'epic'>> {
  if (autoStopped(directory, epic)) return { status: 'blocked', detail: `Stopped by the operator. Run factory auto-unstop ${epic} to allow it.` }
  const config = options.config ?? readFactoryConfig(directory, { requireTest: false })
  assertUnattended(config)
  // The queue reads pull requests again on later passes, so one waiting for CI does not hold up the next epic.
  const opts = { ...options, watch: false }
  const shipped = await continueEpicAutoAfterBuild(directory, epic, opts)
  if (shipped === undefined) {
    const existing = readAutoState(directory, epic)
    // A new round on a shipped epic starts from the latest base too: its old branch is gone.
    const startAt = existing && existing.status !== 'finished' ? undefined : await latestBase(directory, config, options.gitNet)
    const deps = { ...options, ...(startAt ? { startAt } : {}) }
    const preview = await previewEpic(directory, epic, deps)
    if (preview.problems.length) return { status: 'blocked', detail: [...preview.problems, ...(preview.swarm.warnings ?? [])].join('\n') }
    if (!existing || unapprovedEpicChildren(preview, existing).length) await startEpic(directory, epic, { ...deps, approvedBy: CONFIG_APPROVER })
  }
  const text = shipped ?? (await runAuto(directory, epic, opts)).text
  const state = readAutoState(directory, epic)
  if (!state) return { status: 'retry', detail: text }
  const result = classify(state, config, text)
  // A Linear milestone ships what was ready. Say what it left out.
  const left = result.status === 'done' && config.linear ? (await (options.beads ?? realAutoBeads).swarm(directory, epic)).warnings ?? [] : []
  return left.length ? { ...result, detail: [text, ...left].join('\n') } : result
}

const HEADINGS: [Over9Status, string][] = [
  ['held', 'Held for you'], ['blocked', 'Could not start'], ['retry', 'Unfinished'], ['waiting', 'Pull request waiting on GitHub'], ['queued', 'Not reached'], ['done', 'Done'],
]

const READ_FIRST = 5
const READ_FIRST_LINES = 50

/** The merged changes of this run with the most new code, new source files, or no independent review, largest first. */
function readFirst(directory: string, results: Over9Result[], since: string): string[] {
  const rows = results.flatMap(({ epic }) => Object.values(readAutoState(directory, epic)?.children ?? {})).flatMap((child) => {
    const { merged } = child
    if (!merged) return []
    const at = runGit(directory, ['show', '-s', '--format=%ct', merged])
    // Commit times have whole seconds.
    if (!at.ok || Number(at.stdout.trim()) < Math.floor(Date.parse(since) / 1000)) return []
    const diff = (kind: string, ...args: string[]) => runGit(directory, ['diff', '--no-renames', '-z', kind, ...args, `${merged}^1`, merged])
    const stat = diff('--numstat')
    const created = diff('--name-only', '--diff-filter=A')
    if (!stat.ok || !created.ok) return []
    const isCode = (path: string) => !isTestFile(path) && !DOC_FILE.test(path)
    const added = stat.stdout.split('\0').map((row) => row.split('\t')).filter(([, , path]) => path && isCode(path)).reduce((sum, [lines]) => sum + (Number(lines) || 0), 0)
    const files = created.stdout.split('\0').filter((path) => path && isCode(path)).length
    if (!added || (added < READ_FIRST_LINES && !files && !child.reviewSkipped)) return []
    const why = [`${added} new line${added === 1 ? '' : 's'} of code`, files ? `${files} new file${files === 1 ? '' : 's'}` : '', child.reviewSkipped ? 'no independent review' : ''].filter(Boolean).join(', ')
    return [{ added, text: `- ${child.issue}: ${child.title}: ${why}. \`git diff ${merged.slice(0, 12)}^1 ${merged.slice(0, 12)}\`` }]
  })
  return rows.sort((a, b) => b.added - a.added).slice(0, READ_FIRST).map((row) => row.text)
}

function reportText(directory: string, results: Over9Result[], startedAt: Date, now: Date, ending: string): string {
  const since = startedAt.toISOString()
  const issues = new Set(results.flatMap(({ epic }) => Object.keys(readAutoState(directory, epic)?.children ?? {})))
  const runs = readRuns(directory).filter((run) => run.startedAt >= since && issues.has(run.issue))
  const cost = runs.reduce((sum, run) => sum + (run.usage?.cost ?? 0), 0)
  const waived = readFactoryEvents(directory).filter((event) => event.outcome === 'auto-approve-merge' && String(event.at ?? '') >= since && issues.has(String(event.issue)))
  const lines = [
    '# over9 report', '',
    `${since} to ${now.toISOString()}. ${ending}`,
    `${results.filter((result) => result.status === 'done').length} of ${results.length} epic(s) done; ${runs.length} agent run(s)${cost ? `, ${formatCost(cost)} reported` : ''}.`,
  ]
  const reading = readFirst(directory, results, since)
  if (reading.length) lines.push('', '## Read these first', '', 'Merged code most worth your own look. Tests do not catch a design that slowly gets worse.', '', ...reading)
  for (const [status, heading] of HEADINGS) {
    const group = results.filter((result) => result.status === status)
    if (group.length) lines.push('', `## ${heading}`, ...group.flatMap(({ epic, detail }) => ['', `### ${epic}`, '', detail]))
  }
  if (waived.length) lines.push('', '## Merged past a guard without a person', '', ...waived.map((event) => `- ${event.issue}: ${event.reason}`))
  // A child that was sent back and reviewed after all has no reviewSkipped commit.
  const unreviewed = results.flatMap(({ epic }) => Object.values(readAutoState(directory, epic)?.children ?? {})).filter((child) => child.merged && child.reviewSkipped)
  if (unreviewed.length) lines.push('', '## Merged without an independent review', '', ...unreviewed.map((child) => `- ${child.issue}: ${child.title} (${child.merged!.slice(0, 12)})`))
  return `${lines.join('\n')}\n`
}

/** Works through the queue until nothing can move or the deadline passes. Rerunning it resumes from the epics' own state. */
export async function runOver9(directory: string, options: Over9Options = {}): Promise<{ results: Over9Result[]; report: string; text: string }> {
  const { epics: asked, hours = DEFAULT_OVER9_HOURS, intervalSeconds = 15, pollSeconds = 120, signal, ...deps } = options
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) throw new Error('over9 hours must be more than 0 and at most 24.')
  const log = deps.log ?? console.log
  const now = deps.now ?? (() => new Date())
  const plan = await planOver9(directory, { ...deps, ...(asked ? { epics: asked } : {}) })
  log(plan.text)
  const startedAt = now()
  const report = factoryStatePath(directory, `over9/${startedAt.toISOString().replace(/[:.]/g, '-')}.md`)
  mkdirSync(dirname(report), { recursive: true })
  const results: Over9Result[] = plan.epics.map((epic) => ({ epic, status: 'queued', detail: 'over9 did not get to it.' }))
  // Written after every epic, so a killed process still leaves the night so far.
  const write = (ending: string): string => {
    const text = reportText(directory, results, startedAt, now(), ending)
    writeFileSync(report, text)
    return text
  }
  write('Still running, or killed before it could finish.')

  // Aborting admits nothing new; agents already running finish their phase first.
  const stop = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    log(`over9 reached its ${hours} hour limit; letting running agents finish.`)
    stop.abort()
  }, hours * 3600_000)
  const interrupt = () => stop.abort()
  signal?.addEventListener('abort', interrupt, { once: true })
  if (signal?.aborted) stop.abort()
  const stalls = new Map<string, number>()
  try {
    while (!stop.signal.aborted) {
      let progressed = false
      for (const result of results) {
        if (stop.signal.aborted) break
        const { epic } = result
        if (result.status === 'held' || (stalls.get(epic) ?? 0) >= MAX_OVER9_STALLS) continue
        const before = landed(readAutoState(directory, epic))
        const was = result.status
        let next: Omit<Over9Result, 'epic'>
        let limited = false
        try {
          next = await advanceEpic(directory, epic, { ...deps, log, signal: stop.signal, intervalSeconds })
        } catch (error) {
          next = { status: 'retry', detail: errorMessage(error) }
          limited = rateLimitWait(error) !== undefined
        }
        Object.assign(result, next)
        const moved = landed(readAutoState(directory, epic)) > before
        if (moved || (next.status === 'done' && was !== 'done')) progressed = true
        // A tracker's rate limit passes by itself, so it does not use up a try.
        if (!limited) stalls.set(epic, next.status === 'retry' && !moved ? (stalls.get(epic) ?? 0) + 1 : 0)
        if (next.status !== was || next.status === 'retry') log(`over9 ${epic}: ${next.status}. ${next.detail.split('\n')[0]}`)
        write('Still running, or killed before it could finish.')
      }
      const pending = results.some((result) => result.status === 'waiting' || (result.status === 'retry' && (stalls.get(result.epic) ?? 0) < MAX_OVER9_STALLS))
      if (pending) await pause(pollSeconds, stop.signal)
      // Finishing one epic can unblock another, or issues left out of one already done, so progress earns another pass.
      else if (!progressed) break
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', interrupt)
  }
  const text = write(timedOut ? `Stopped at the ${hours} hour limit. Run factory over9 again to resume.` : signal?.aborted ? 'Stopped by a signal. Run factory over9 again to resume.' : 'Nothing more could move without a person.')
  return { results, report, text }
}

function pause(seconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, seconds * 1000)
    signal.addEventListener('abort', done, { once: true })
  })
}
