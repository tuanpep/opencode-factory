// Full auto without a person: transient failures retry with backoff, orphaned runs are recorded, and holds caused
// by a passing failure clear themselves.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isPassingFailure, runAuto, startEpic, tickBackoffSeconds } from '../dist/core/auto.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { failedAttempts, isRunnerOf, isTransientRun, readRuns, recoverOrphanRuns, retryDelay } from '../dist/core/runner.js'
import { appendFactoryEvent, readFactoryEvents } from '../dist/core/state.js'
import { COMPLETE } from './factory-auto-fixtures.mjs'

const T0 = Date.parse('2026-12-19T10:00:00.000Z')
const iso = (ms) => new Date(ms).toISOString()
const run = (n, extra = {}) => ({ id: `run-${n}`, issue: 'app-1', phase: 'building', runner: 'x', startedAt: iso(T0 + n * 60_000), endedAt: iso(T0 + n * 60_000 + 30_000), exit: 1, timedOut: false, result: 'no-outcome', log: 'l', ...extra })
const entered = [{ at: iso(T0), issue: 'app-1', to: 'building' }]
const locked = { error: 'SQLiteError: database is locked' }

test('transient no-outcome runs do not use up attempts until past the allowance', () => {
  const history = (runs) => ({ events: entered, runs })
  assert.equal(failedAttempts('/unused', 'app-1', 'building', history([run(1, locked), run(2, locked)])), 0)
  assert.equal(failedAttempts('/unused', 'app-1', 'building', history([1, 2, 3, 4, 5].map((n) => run(n, locked)))), 2, 'an outage still ends')
  assert.equal(failedAttempts('/unused', 'app-1', 'building', history([run(1), run(2, locked)])), 1)
  assert.equal(failedAttempts('/unused', 'app-1', 'building', history([run(1, { ...locked, timedOut: true })])), 1, 'a timeout is never transient')
  assert.equal(failedAttempts('/unused', 'app-1', 'building', history([run(1, { interrupted: true })])), 0)
  assert.equal(isTransientRun(run(1, { error: 'provider returned 429 Too Many Requests' })), true)
  assert.equal(isTransientRun(run(1, { error: 'exit 1' })), false)
  assert.equal(isTransientRun(run(1, { ...locked, result: 'moved' })), false)
})

test('the retry delay doubles with each transient failure in a row and resets after another kind', () => {
  const history = (runs) => ({ events: entered, runs })
  const end1 = Date.parse(run(1).endedAt)
  assert.equal(retryDelay('/unused', 'app-1', 'building', end1 + 10_000, history([run(1, locked)])), 20_000)
  const end2 = Date.parse(run(2).endedAt)
  assert.equal(retryDelay('/unused', 'app-1', 'building', end2, history([run(1, locked), run(2, locked)])), 60_000)
  assert.equal(retryDelay('/unused', 'app-1', 'building', end2, history([run(1, locked), run(2)])), 0, 'the last run was not transient')
  assert.equal(retryDelay('/unused', 'app-1', 'building', end1 + 31_000, history([run(1, locked)])), 0)
  const many = Array.from({ length: 12 }, (_, n) => run(n + 1, locked))
  assert.equal(retryDelay('/unused', 'app-1', 'building', Date.parse(many.at(-1).endedAt), history(many)), 600_000, 'capped at 10 minutes')
  assert.deepEqual([1, 2, 3, 4, 9].map((n) => tickBackoffSeconds(15, n)), [15, 30, 60, 120, 300])
})

test('only a passing cause makes a hold retry itself', () => {
  assert.equal(isPassingFailure('could not set up its worktree: Beads command failed (br label exited 1)'), true)
  assert.equal(isPassingFailure("fatal: Unable to create '/r/.git/index.lock': File exists."), true)
  assert.equal(isPassingFailure('the setup command failed: npm ERR! network ECONNRESET'), true)
  assert.equal(isPassingFailure('could not set up its worktree: /r-factory/ep.1 already exists; remove it or release the child.'), false)
  assert.equal(isPassingFailure('the setup command failed: Cannot find module x'), false)
})

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'factory-orphan-'))
  execFileSync('git', ['init', '-q', dir])
  const runs = join(dir, '.git', 'factory', 'runs')
  mkdirSync(runs, { recursive: true })
  return { dir, runs, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const DEAD_PID = 999_999_999

test('a run whose Factory process died is recorded once, as transient, with its runner stopped', () => {
  const { dir, runs, cleanup } = repo()
  try {
    const active = { id: 'run-20261219100000-aaaaaa', issue: 'app-1', phase: 'building', startedAt: iso(T0), log: join(runs, 'x.log'), workdir: dir, pid: DEAD_PID, childPid: 4242 }
    writeFileSync(join(runs, 'app-1.active.json'), JSON.stringify(active))
    writeFileSync(join(runs, 'app-2.active.json'), JSON.stringify({ ...active, id: 'run-live', issue: 'app-2', pid: process.pid }))
    const killed = []
    const recovered = recoverOrphanRuns(dir, { now: () => new Date(T0 + 60_000), kill: (pid) => killed.push(pid), isRunner: () => true })
    assert.equal(recovered.length, 1, 'a run whose owner is alive is left alone')
    assert.deepEqual(killed, [4242])
    const [record] = readRuns(dir)
    assert.equal(record.id, active.id)
    assert.equal(record.result, 'no-outcome')
    assert.equal(record.interrupted, true)
    assert.equal(record.transient, true)
    assert.equal(existsSync(join(runs, 'app-1.active.json')), false)
    assert.equal(existsSync(join(runs, 'app-2.active.json')), true)
    assert.equal(readFactoryEvents(dir).at(-1).outcome, 'no-outcome')
    assert.deepEqual(recoverOrphanRuns(dir, { kill: () => true }), [], 'recorded once')

    // A runner PID that now belongs to another program is not killed, but the run is still recorded.
    writeFileSync(join(runs, 'app-4.active.json'), JSON.stringify({ ...active, id: 'run-reused', issue: 'app-4' }))
    const spared = []
    assert.equal(recoverOrphanRuns(dir, { kill: (pid) => spared.push(pid), isRunner: () => false }).length, 1)
    assert.deepEqual(spared, [])

    // A run that reported before its owner died keeps its outcome.
    writeFileSync(join(runs, 'app-3.active.json'), JSON.stringify({ ...active, id: 'run-reported', issue: 'app-3' }))
    appendFactoryEvent(dir, { at: iso(T0), issue: 'app-3', session: 'run-reported', agent: 'factory', phase: 'building', outcome: 'review', to: 'review', reason: 'Built.' })
    const [moved] = recoverOrphanRuns(dir, { kill: () => true })
    assert.equal(moved.result, 'moved')
    assert.equal(moved.transient, undefined)
  } finally {
    cleanup()
  }
})

test('a runner is recognised by its FACTORY_RUN, or on other systems by its age', () => {
  const environ = (run) => () => `PATH=/bin\0FACTORY_RUN=${run}\0HOME=/h`
  assert.equal(isRunnerOf(42, 'run-a', iso(T0), { platform: 'linux', readEnviron: environ('run-a') }), true)
  assert.equal(isRunnerOf(42, 'run-a', iso(T0), { platform: 'linux', readEnviron: environ('run-ab') }), false, 'exact match only')
  assert.equal(isRunnerOf(42, 'run-a', iso(T0), { platform: 'linux', readEnviron: () => { throw new Error('ESRCH') } }), false)
  assert.equal(isRunnerOf(42, 'run-a', iso(T0), { platform: 'darwin', nowMs: T0 + 60_000 }), true)
  assert.equal(isRunnerOf(42, 'run-a', iso(T0), { platform: 'darwin', nowMs: T0 + 7 * 3_600_000 }), false)
  assert.equal(isRunnerOf(0, 'run-a', iso(T0), { platform: 'darwin', nowMs: T0 }), false)
})

test('recovering an orphaned run stops its runner process group', { skip: process.platform === 'win32' }, async () => {
  const { dir, runs, cleanup } = repo()
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { detached: true, stdio: 'ignore', env: { ...process.env, FACTORY_RUN: 'run-x' } })
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve(signal)))
  try {
    writeFileSync(join(runs, 'app-1.active.json'), JSON.stringify({ id: 'run-x', issue: 'app-1', phase: 'building', startedAt: new Date().toISOString(), log: 'l', workdir: dir, pid: DEAD_PID, childPid: child.pid }))
    assert.equal(recoverOrphanRuns(dir).length, 1)
    assert.equal(await exited, 'SIGKILL')
  } finally {
    try { process.kill(child.pid, 'SIGKILL') } catch {}
    cleanup()
  }
})

// ---- full auto, end to end, with the scheduler's real decisions -------------------------------------------------

function memoryBeads(issues) {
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
    claimAs: (_dir, id, actor) => Object.assign(get(id), { assignee: actor, status: 'in_progress' }),
    addLabel: (_dir, id, label) => {
      const issue = get(id)
      if (!issue.labels.includes(label)) issue.labels.push(label)
    },
    removeLabel: (_dir, id, label) => {
      const issue = get(id)
      issue.labels = issue.labels.filter((item) => item !== label)
    },
    close: (_dir, id) => { get(id).status = 'closed' },
    reopen: (_dir, id) => { get(id).status = 'open' },
    children: (_dir, epic) => children(epic).map((issue) => structuredClone(issue)),
    ready: (_dir, epic) => children(epic).filter((issue) => issue.status === 'open' && !issue.assignee).map((issue) => structuredClone(issue)),
    swarm: (_dir, epic) => ({ epic_id: epic, swarmable: true, errors: null, warnings: null, total_issues: children(epic).length, closed_issues: 0, max_parallelism: 1, ready_fronts: [] }),
  }
}

function project() {
  const root = mkdtempSync(join(tmpdir(), 'factory-humanless-'))
  const directory = join(root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', directory])
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim()
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(directory, 'check.js'), 'process.exit(0)\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return { directory, cleanup: () => { try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch {} } }
}

const config = parseFactoryConfig(JSON.stringify({ runner: { command: ['agent', '{prompt}'] }, integrate: ['node', 'check.js'], autoConcurrency: 1, maxAttempts: 1, autoApprove: true }), { requireTest: false })
const epic = [{ id: 'ep', title: 'Epic', issue_type: 'epic' }, { id: 'ep.1', parent: 'ep', issue_type: 'task', title: 'A', description: `Files: a.txt${COMPLETE}` }]

// Each read of the clock moves 31 s on, so every backoff (30 s for a run, 60 s for a hold after two reads) has passed.
const jumpingClock = () => {
  let at = Date.now()
  return () => new Date((at += 31_000))
}

// A stand-in agent: the first `failFirst` building runs die on a locked database; the next builds, review approves.
function agent(beads, now, failFirst) {
  let failures = 0
  return async (directory, issue, { workdir }) => {
    const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
    const base = { id: `run-${Math.random().toString(16).slice(2, 8)}`, issue, phase, runner: 'fake', startedAt: now().toISOString(), exit: 0, timedOut: false, log: '' }
    if (phase === 'building' && failures < failFirst) {
      failures++
      const record = { ...base, endedAt: now().toISOString(), exit: 1, error: 'SQLiteError: database is locked', result: 'no-outcome', transient: true }
      appendFileSync(join(directory, '.git', 'factory', 'runs.jsonl'), `${JSON.stringify(record)}\n`)
      return record
    }
    const actor = { session: base.id, agent: phase === 'review' ? 'review' : 'factory' }
    if (phase === 'building') {
      writeFileSync(join(workdir, 'a.txt'), 'a\n')
      await moveIssue(directory, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor })
    } else {
      const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'Looks right.' })
      await moveIssue(directory, report, { beads, actor, extra })
    }
    return { ...base, endedAt: now().toISOString(), result: 'moved' }
  }
}

test('full auto rides out transient run failures that would otherwise use up maxAttempts', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epic)
    const now = jumpingClock()
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config, now, runPhase: agent(beads, now, 2), intervalSeconds: 0.02, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.ok(!lines.some((line) => /waits for you/.test(line)), lines.join('\n'))
    assert.equal(beads.db.get('ep.1').status, 'closed')
  } finally {
    cleanup()
  }
})

test('a hold from a passing failure clears itself and the child lands', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epic)
    const addLabel = beads.addLabel
    let refused = 0
    beads.addLabel = (dir, id, label) => {
      if (label === 'factory:building' && refused < 1) {
        refused++
        throw new Error('Beads command failed (br label exited 1: database is locked)')
      }
      return addLabel(dir, id, label)
    }
    const now = jumpingClock()
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config, now, runPhase: agent(beads, now, 0), intervalSeconds: 0.02, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.ok(lines.some((line) => /paused, Factory retries it/.test(line)), lines.join('\n'))
    assert.ok(lines.some((line) => /retrying \(1\/3\)/.test(line)), lines.join('\n'))
    const state = JSON.parse(readFileSync(join(directory, '.git', 'factory', 'auto', 'ep.json'), 'utf8'))
    assert.equal(state.children['ep.1'].holdRetries, 1)
    assert.ok(state.children['ep.1'].merged)
  } finally {
    cleanup()
  }
})
