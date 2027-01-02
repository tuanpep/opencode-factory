// Shared by the scripts/factory-auto*.test.mjs files: in-memory Beads, a temporary repository, and stand-in agents and `gh`.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runAuto, startEpic } from '../dist/core/auto.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { readFactoryEvents } from '../dist/core/state.js'

// An in-memory Beads with the calls epic automation makes.
export function memoryBeads(issues) {
  const db = new Map(issues.map((issue) => [issue.id, { status: 'open', labels: [], deps: [], ...issue }]))
  const get = (id) => {
    const issue = db.get(id)
    if (!issue) throw new Error(`no ${id}`)
    return issue
  }
  const children = (epic) => [...db.values()].filter((issue) => issue.parent === epic)
  return {
    db,
    show: (_dir, id) => structuredClone(get(id)),
    isReady: () => true,
    claim: () => {},
    claimAs: (_dir, id, actor) => {
      const issue = get(id)
      if (issue.assignee) throw new Error('claimed')
      Object.assign(issue, { assignee: actor, status: 'in_progress' })
    },
    addLabel: (_dir, id, label) => {
      const issue = get(id)
      if (!issue.labels.includes(label)) issue.labels.push(label)
    },
    removeLabel: (_dir, id, label) => {
      const issue = get(id)
      issue.labels = issue.labels.filter((item) => item !== label)
    },
    close: (_dir, id) => {
      get(id).status = 'closed'
    },
    reopen: (_dir, id) => {
      get(id).status = 'open'
    },
    create: (_dir, { parent, title, description, priority }) => {
      const id = `${parent}.${children(parent).length + 1}`
      db.set(id, { id, parent, title, description, priority, issue_type: 'task', status: 'open', labels: [], deps: [] })
      return id
    },
    children: (_dir, epic) => children(epic).map((issue) => structuredClone(issue)),
    ready: (_dir, epic) =>
      children(epic)
        .filter((issue) => issue.status === 'open' && !issue.assignee && issue.deps.every((dep) => get(dep).status === 'closed'))
        .map((issue) => structuredClone(issue)),
    swarm: (_dir, epic) => ({ epic_id: epic, swarmable: true, errors: null, warnings: null, total_issues: children(epic).length, closed_issues: 0, max_parallelism: 2, ready_fronts: [] }),
  }
}

export function project(files = {}) {
  // Git reports long, resolved paths; a short Windows temp path (RUNNER~1) would not match the worktrees it lists.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-auto-')))
  const directory = join(root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', directory])
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim()
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(directory, 'check.js'), "if (require('fs').existsSync('broken.txt')) { console.log('broken'); process.exit(1) }\n")
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text)
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return { root, directory, git, cleanup: () => {
      // Windows can hold a just-used temporary folder briefly (EBUSY); leaving it behind is harmless.
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      } catch {}
    } }
}

export const configFor = (extra = {}) =>
  parseFactoryConfig(JSON.stringify({ runner: { command: ['agent', '{prompt}'] }, integrate: ['node', 'check.js'], autoConcurrency: 2, maxAttempts: 2, ...extra }), { requireTest: false })

// A stand-in agent: building writes the child's file in its worktree, review approves.
export function fakeAgent(beads, edit, trace = { active: 0, max: 0, order: [] }) {
  return async (directory, issue, { workdir }) => {
    const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
    trace.active++
    trace.max = Math.max(trace.max, trace.active)
    trace.order.push(`${issue}:${phase}`)
    await new Promise((resolve) => setTimeout(resolve, 40))
    trace.active--
    const actor = { session: `run-${issue}`, agent: phase === 'review' ? 'review' : 'factory' }
    if (phase === 'building') {
      edit(workdir, issue)
      await moveIssue(directory, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor })
    } else {
      const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'Looks right.' })
      await moveIssue(directory, report, { beads, actor, extra })
    }
    return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
  }
}

// Children get complete issue text, so under autoApprove they build without a planning session first.
export const COMPLETE = '\n\nDone when: the tests pass.'
export const epicIssues = (children) => [{ id: 'ep', title: 'Epic', issue_type: 'epic' }, ...children.map((child) => ({ parent: 'ep', issue_type: 'task', ...child, description: `${child.description ?? child.title}${COMPLETE}` }))]

// A holdout directory beside the repository: it fails when the merged result has bad.txt, and prints a secret marker.
export function holdoutProject(directory) {
  const holdout = join(dirname(directory), 'repo-holdout')
  mkdirSync(holdout)
  writeFileSync(join(holdout, 'hold.js'), "if (require('fs').existsSync('bad.txt')) { console.log('not ok - HOLDOUT-SECRET-MARKER checks the cart'); console.log('not ok - second'); process.exit(1) }\n")
  return holdout
}

// ---- ship -------------------------------------------------------------------------------------------------------

// A stand-in `gh`: answers each call the ship step makes and records it.
export function fakeGh({ required = true, views = [], mergeFails = false, logs = '', cleanStatus = false, unprotected = false, mergeError = '', onView, threads } = {}) {
  const calls = []
  let viewed = 0
  const ok = (stdout) => ({ exit: 0, stdout, stderr: '' })
  const gh = async (args) => {
    calls.push(args)
    const key = args.slice(0, 2).join(' ')
    if (key === 'pr list') return ok('[]')
    if (key === 'pr create') return ok('https://github.com/acme/app/pull/7\n')
    if (args[0] === 'api' && args[1] === 'graphql') return threads ? ok(JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: typeof threads === 'function' ? threads() : threads } } } } })) : { exit: 1, stdout: '', stderr: 'no threads scripted' }
    if (args[0] === 'api' && args[1].includes('/rules/branches/')) return ok(required ? '[{"type":"required_status_checks"}]' : '[]')
    if (args[0] === 'api') return ok('{"name":"main","protected":false}')
    if (key === 'pr merge' && cleanStatus && args.includes('--auto')) return { exit: 1, stdout: '', stderr: 'GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)' }
    if (key === 'pr merge' && unprotected && args.includes('--auto')) return { exit: 1, stdout: '', stderr: 'GraphQL: Pull request Protected branch rules not configured for this branch (enablePullRequestAutoMerge)' }
    if (key === 'pr merge' && mergeError) return { exit: 1, stdout: '', stderr: mergeError }
    if (key === 'pr merge') return mergeFails ? { exit: 1, stdout: '', stderr: 'auto-merge is not allowed for this repository' } : ok('')
    if (key === 'pr view') {
      onView?.(viewed)
      return ok(JSON.stringify(views[Math.min(viewed++, views.length - 1)]) ?? '')
    }
    if (key === 'run view') return ok(logs)
    return { exit: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` }
  }
  return { gh, calls }
}

export const openView = { state: 'OPEN', autoMergeRequest: { mergeMethod: 'SQUASH' }, statusCheckRollup: [{ __typename: 'CheckRun', name: 'check', status: 'IN_PROGRESS', conclusion: '' }], mergeable: 'MERGEABLE', url: 'https://github.com/acme/app/pull/7' }

export const mergedView = { state: 'MERGED', mergedAt: '2026-12-19T10:00:00Z', mergeCommit: { oid: 'a'.repeat(40) }, statusCheckRollup: [{ __typename: 'CheckRun', name: 'check', status: 'COMPLETED', conclusion: 'SUCCESS' }], url: 'https://github.com/acme/app/pull/7' }

export function withRemote(root, directory, git) {
  const remote = join(root, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', remote])
  git('remote', 'add', 'origin', remote)
  return (...args) => execFileSync('git', ['--git-dir', remote, ...args], { encoding: 'utf8' }).trim()
}

export async function finishedEpic(extraConfig, ghOptions, { edit = (workdir) => writeFileSync(join(workdir, 'a.txt'), 'a\n'), before } = {}) {
  const env = project()
  const remoteGit = withRemote(env.root, env.directory, env.git)
  before?.(env)
  const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
  const config = configFor(extraConfig)
  const fake = fakeGh(ghOptions)
  const runPhase = fakeAgent(beads, edit)
  await startEpic(env.directory, 'ep', { approvedBy: 'tester', beads, config })
  const lines = []
  const summary = await runAuto(env.directory, 'ep', { beads, config, runPhase, gh: fake.gh, intervalSeconds: 0.02, log: (line) => lines.push(line) })
  return { ...env, remoteGit, beads, config, fake, summary, lines }
}

// Full auto: a pull request that cannot merge goes back to building as a new child of the epic.
export const failingView = { ...openView, statusCheckRollup: [{ __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/app/actions/runs/42/job/9' }] }

export const conflictView = { ...openView, statusCheckRollup: [{ __typename: 'CheckRun', name: 'check', status: 'COMPLETED', conclusion: 'SUCCESS' }], mergeable: 'CONFLICTING' }

export const fullAuto = (ship = {}) => ({ autoApprove: true, ship: { autoMerge: 'squash', ...ship } })

export const shipEvents = (directory) => readFactoryEvents(directory).filter((event) => event.source === 'ship').map((event) => event.outcome)

export const pushes = (directory) => readFactoryEvents(directory).filter((event) => event.outcome === 'ship-pushed').map((event) => event.commit)
