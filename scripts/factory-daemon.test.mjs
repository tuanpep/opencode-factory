import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { printBoard } from '../dist/cli/factory.js'
import { readAutoState, setEpicWatch } from '../dist/core/auto.js'
import { saveAutoState } from '../dist/core/auto/epic-state.js'
import { PHASES, currentPhase } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { boardAttention, collectBoard, runnable, tick } from '../dist/core/daemon.js'
import { failedAttempts, isWorkingPhase, readRuns, recoverOrphanRuns } from '../dist/core/runner.js'
import { factoryStatePath } from '../dist/core/state.js'
import { saveSingleState, readSingleState } from '../dist/core/single-state.js'
import { mustGit } from '../dist/core/worktree.js'

function repo(t) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-daemon-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mustGit(directory, ['init', '-q'])
  return directory
}

test('status explains current holds even after their logs leave recent runs', async (t) => {
  const directory = repo(t)
  const ids = ['manual', 'epic', 'active', 'waiting', 'closed', 'reentered', 'guard']
  const events = ids.map(issue => ({ issue, to: 'building', at: issue === 'reentered' ? '2026-01-03' : '2026-01-01' }))
  const runs = ids.map(issue => ({ issue, phase: 'building', startedAt: '2026-01-02', log: `${issue}.log`,
    result: issue === 'guard' ? 'tampered' : 'no-outcome', timedOut: true, session: `ses_${issue}` }))
  runs.push(...Array.from({ length: 21 }, () => ({ issue: 'other', result: 'moved' })))
  const board = await collectBoard(directory, { events, runs, runScope: 'phase', show: (_, id) => ({
    labels: ['factory:building'], status: id === 'closed' ? 'closed' : 'open',
  }) })
  board.columns.building.find(card => card.id === 'waiting').approvals.push({ id: 'pending' })
  const output = printBoard(board, [{ issue: 'active' }], { maxAttempts: 1 }, new Set(['epic']))
  assert.match(output, /Needs attention:\n  manual building: Retry limit reached/)
  assert.match(output, /Timed out .*manual\.log  OpenCode session: ses_manual/)
  assert.match(output, /factory run manual/)
  assert.match(output, /factory auto-status/)
  assert.match(output, /guard building: Factory detected tampering/)
  assert.doesNotMatch(output, /99 failed|factory run (epic|guard)|(active|waiting|closed|reentered)\.log/)
  assert.doesNotMatch(printBoard(board, [], { maxAttempts: 2 }, new Set()), /Retry limit reached/)
})

test('status attributes retries to the current phase entry but retains cross-phase integrity holds', async (t) => {
  const directory = repo(t)
  const events = ['retry', 'guard'].map(issue => ({ issue, to: 'review', at: '2026-01-03' }))
  const runs = [
    { issue: 'retry', phase: 'review', startedAt: '2026-01-04', result: 'no-outcome', log: 'current.log', session: 'ses_primary' },
    { issue: 'retry', phase: 'review', startedAt: '2026-01-02', result: 'no-outcome', log: 'old.log', session: 'ses_previous' },
    { issue: 'guard', phase: 'building', startedAt: '2026-01-02', result: 'tampered', log: 'guard.log' },
  ]
  const board = await collectBoard(directory, { events, runs, runScope: 'phase', show: () => ({ labels: ['factory:review'] }) })
  const items = boardAttention(board, new Set(), { maxAttempts: 1 }, new Set())
  assert.deepEqual(items.map(item => [item.reason, item.cause, item.action, item.evidence?.log]), [
    ['retry-limit', 'unknown', 'retry', 'current.log'], ['tampered', 'integrity', 'inspect', 'guard.log'],
  ])
  const output = printBoard(board, [], { maxAttempts: 1 }, new Set())
  assert.match(output, /current\.log  OpenCode session: ses_primary/)
  assert.doesNotMatch(output, /old\.log|ses_previous|factory run guard/)
  assert.match(output, /Ignored outcome \(building\). Log: guard\.log/)
})

test('status distinguishes primary timeout, interruption and expiring backoff; recovery clears advice', async (t) => {
  const directory = repo(t)
  const now = Date.now()
  const endedAt = new Date(now).toISOString()
  const config = { maxAttempts: 5, phaseLimits: { building: { maxAttempts: 1 } } }
  const events = ['timeout', 'interrupted', 'transient', 'active', 'approved', 'recovered', 'reentered'].map(issue => ({
    issue, to: 'building', at: issue === 'reentered' ? endedAt : '2026-01-01',
  }))
  const failure = (issue, fields = {}) => ({ issue, phase: 'building', startedAt: '2026-01-02', endedAt, result: 'no-outcome', log: `${issue}.log`, ...fields })
  const runs = [failure('timeout', { timedOut: true, transient: true }), ...Array.from({ length: 4 }, () => failure('interrupted', { interrupted: true })),
    failure('transient', { transient: true }), failure('transient', { transient: true }),
    failure('active'), failure('approved'), failure('recovered'), failure('recovered', { result: 'moved' }), failure('reentered')]
  const board = await collectBoard(directory, { events, runs, runScope: 'phase', nowMs: now, show: () => ({ labels: ['factory:building'] }) })
  board.columns.building.find(card => card.id === 'approved').approvals.push({ id: 'pending' })
  const active = new Set(['active'])
  const managed = new Set(['interrupted', 'transient'])
  const classify = at => boardAttention(board, active, config, managed, at).map(item => [item.issue, item.reason, item.cause, item.action, item.retryAt])
  assert.deepEqual(classify(now), [
    ['timeout', 'retry-limit', 'timeout', 'retry', undefined],
    ['interrupted', 'retry-limit', 'interrupted', 'inspect-epic', undefined],
    ['transient', 'backoff', 'transient', 'wait', new Date(now + 60_000).toISOString()],
  ])
  assert.deepEqual(classify(now + 240_000), [
    ['timeout', 'retry-limit', 'timeout', 'retry', undefined],
    ['interrupted', 'retry-limit', 'interrupted', 'inspect-epic', undefined],
  ])
  const output = printBoard(board, [{ issue: 'active' }], config, managed)
  assert.match(output, /interrupted building: Retry limit reached/)
  assert.match(output, /Waiting to retry:\n  transient building:/)
  assert.match(output, /transient building: Transient primary failure/)
  assert.doesNotMatch(output, /factory run (interrupted|transient|active|approved|recovered|reentered)/)
})

test('orphan cleanup does not record a primary attempt if the primary never started', (t) => {
  const directory = repo(t)
  const path = factoryStatePath(directory, 'runs/app-1.active.json')
  mkdirSync(dirname(path), { recursive: true })
  const marker = { id: 'run-1', issue: 'app-1', phase: 'review', startedAt: '2026-01-01', primaryStartedAt: null, childPid: 123, pid: 2_147_483_647 }
  writeFileSync(path, JSON.stringify(marker))
  const stopped = []
  assert.deepEqual(recoverOrphanRuns(directory, { isRunner: () => true, kill: pid => stopped.push(pid) }), [])
  assert.deepEqual(stopped, [123])
  assert.deepEqual(readRuns(directory), [])
  writeFileSync(path, JSON.stringify({ ...marker, primaryStartedAt: marker.startedAt }))
  assert.equal(recoverOrphanRuns(directory, { isRunner: () => false })[0].interrupted, true)
})

test('indexed board matches full-history lookups and keeps log order', async (t) => {
  const directory = repo(t)
  const events = [
    { issue: 'build', to: 'building', at: '2026-01-03' },
    { issue: 'review', to: 'review', at: '2026-01-03' },
    { issue: 'done', to: 'done' },
    { issue: 'missing' }, { issue: 'unlabeled' }, { issue: 42 },
    { issue: 'build', to: 'building', at: '2026-01-01' },
  ]
  const runs = [
    ...Array.from({ length: 21 }, (_, id) => ({ id, issue: 'not-on-board', result: 'moved' })),
    { issue: 'build', phase: 'building', startedAt: '2026-01-02', result: 'no-outcome' },
    ...Array.from({ length: 4 }, () => ({ issue: 'build', phase: 'building', startedAt: '2026-01-03', result: 'no-outcome', transient: true })),
    { issue: 'build', phase: 'building', startedAt: '2026-01-04', result: 'no-outcome', timedOut: true, transient: true },
    { issue: 'review', phase: 'building', startedAt: '2026-01-02', result: 'tampered' },
    { issue: 'done', phase: 'review', startedAt: '2026-01-03', result: 'tampered' },
    { issue: 'build', phase: 'building', startedAt: '2026-01-01', result: 'no-outcome' },
  ]
  const approvals = [
    { id: 'first', status: 'pending', report: { issue: 'build' } },
    { id: 'elsewhere', status: 'pending', report: { issue: 'not-on-board' } },
    { id: 'settled', status: 'approved', report: { issue: 'review' } },
    { id: 'last', status: 'pending', report: { issue: 'build' } },
  ]
  const approvalsFile = factoryStatePath(directory, 'approvals.json')
  mkdirSync(dirname(approvalsFile), { recursive: true })
  writeFileSync(approvalsFile, JSON.stringify(approvals))
  const issues = new Map([
    ['build', { title: 'Builder', status: 'open', labels: ['factory:build', 'bug'] }],
    ['review', { labels: ['factory:review'] }],
    ['done', { status: 'closed', labels: ['factory:done'] }],
    ['unlabeled', { labels: ['bug'] }],
  ])
  const ids = [...new Set(events.map((event) => event.issue).filter((id) => typeof id === 'string'))]
  const pending = approvals.filter((approval) => approval.status === 'pending')
  const columns = Object.fromEntries(PHASES.map((phase) => [phase, []]))
  for (const id of ids) {
    const issue = issues.get(id)
    const phase = currentPhase(issue?.labels)?.phase
    if (!phase) continue
    columns[phase].push({
      id, title: issue.title ?? '', status: issue.status, phase,
      labels: issue.labels.filter((label) => !label.startsWith('factory:')),
      approvals: pending.filter((approval) => approval.report.issue === id),
      attempts: isWorkingPhase(phase) ? failedAttempts(directory, id, phase, { events, runs }) : 0,
      lastEvent: events.filter((event) => event.issue === id).at(-1),
      lastRun: runs.filter((run) => run.issue === id).at(-1),
    })
  }
  const board = await collectBoard(directory, { events, runs, showMany: (_, keys) => {
    assert.deepEqual(keys, ids)
    return issues
  } })
  assert.deepEqual(board, { columns, approvals: pending, problems: [{ id: 'missing', error: 'Beads has no issue missing.' }], runs: runs.slice(-20).reverse() })
  assert.equal(board.columns.building[0].attempts, 2)
  assert.equal(board.columns.review[0].attempts, 99)
})

test('phase limits govern daemon eligibility and status retry counts', async (t) => {
  const directory = repo(t)
  const config = parseFactoryConfig('{"phaseLimits":{"review":{"maxAttempts":1},"triage":{"maxAttempts":3}}}', { requireTest: false })
  const issues = { builder: 'building', reviewer: 'review', triager: 'triage', guarded: 'review', waiting: 'review' }
  const events = Object.entries(issues).map(([issue, to]) => ({ issue, to, at: '2026-01-01' }))
  const runs = Object.entries(issues).flatMap(([issue, phase]) => Array.from({ length: issue === 'triager' ? 2 : 1 }, () => ({
    issue, phase: issue === 'guarded' ? 'building' : phase, result: issue === 'guarded' ? 'tampered' : 'no-outcome', startedAt: '2026-01-02',
  })))
  const board = await collectBoard(directory, { events, runs, runScope: 'phase', show: (_, id) => ({ labels: [`factory:${issues[id]}`] }) })
  board.columns.review.find(card => card.id === 'waiting').approvals.push({ id: 'pending' })
  assert.deepEqual(runnable(board, config).map(card => card.id), ['triager', 'builder'])
  const output = printBoard(board, [], config, new Set())
  assert.match(output, /reviewer review: Retry limit reached \(1\/1 counted failures\)/)
  assert.match(output, /guarded review: Factory detected tampering/)
  assert.doesNotMatch(output, /factory run (triager|builder|waiting|guarded)/)
})

test('single PR observation does not delay unrelated work or clean up during a phase', async (t) => {
  const directory = repo(t)
  const config = parseFactoryConfig('{"ship":true}', { requireTest: false })
  const url = 'https://example.invalid/pull/9'
  saveSingleState(directory, { issue: 'single', base: 'abc', landed: 'abc', branch: 'factory/single', baseRef: 'main',
    ship: { status: 'open', remote: 'origin', branch: 'factory/single', base: 'main', pr: { number: 9, url } } })
  const running = new Map()
  let finish, release, observed
  const called = new Promise((resolve) => { observed = resolve })
  const read = new Promise((resolve) => { release = resolve })
  const run = new Promise((resolve) => { finish = resolve })
  const overrides = { config, slots: { tryAcquire: () => () => {} }, runPhase: () => run,
    collectBoard: () => collectBoard(directory, { events: [{ issue: 'local' }], runs: [], show: () => ({ labels: ['factory:building'] }) }),
    ship: { gh: () => { observed(); return read }, beads: { show: () => ({ status: 'closed' }) } } }
  const pass = tick(directory, { running, overrides })
  await called
  await setImmediate()
  const started = running.has('local')
  release({ exit: 0, stdout: JSON.stringify({ state: 'MERGED', url }), stderr: '' })
  try {
    await pass
    assert.ok(started)
    assert.equal(readSingleState(directory, 'single').ship.status, 'open')
  } finally {
    finish({ result: 'moved' })
    await Promise.all([...running.values()].map((job) => job.promise))
  }
  await tick(directory, { running, overrides })
  assert.equal(readSingleState(directory, 'single').ship.status, 'merged')
})

test('fresh conflict cannot sync the checkout during a local phase', async (t) => {
  const directory = repo(t)
  const config = parseFactoryConfig('{"ship":true}', { requireTest: false })
  const url = 'https://example.invalid/pull/10'
  saveSingleState(directory, { issue: 'single', worktree: directory, base: 'abc', landed: 'abc', branch: 'factory/single', baseRef: 'main',
    ship: { status: 'open', remote: 'origin', branch: 'factory/single', base: 'main', pr: { number: 10, url } } })
  let fetches = 0
  const { watchSingles } = await import('../dist/core/single.js')
  await watchSingles(directory, { config, checkoutBusy: () => true,
    gh: () => ({ exit: 0, stdout: JSON.stringify({ state: 'OPEN', mergeable: 'CONFLICTING', url }) }),
    gitNet: () => { fetches++; throw Error('unexpected fetch') } })
  assert.equal(fetches, 0)
  assert.equal(readSingleState(directory, 'single').ship.status, 'open')
})

for (const late of [false, true]) test(`daemon starts ${late ? 'newly ready' : 'queued'} unrelated local work while an epic PR read is pending`, { timeout: 10000 }, async (t) => {
  const directory = repo(t)
  const policy = '{"ship":true,"concurrency":3}'
  writeFileSync(join(directory, 'factory.json'), policy)
  mustGit(directory, ['add', 'factory.json'])
  mustGit(directory, ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'policy'])
  const config = parseFactoryConfig(policy, { requireTest: false })
  const url = 'https://example.invalid/pull/7'
  saveAutoState(directory, { epic: 'ep', status: 'finished', branch: 'factory/ep', baseRef: 'main', approvedAt: 'now', approvedShipping: JSON.stringify(config),
    ship: { status: 'open', remote: 'origin', branch: 'factory/ep', base: 'main', pr: { number: 7, url } } })
  setEpicWatch(directory, 'ep', 1, 0)
  let releasePr
  const read = new Promise((resolve) => { releasePr = resolve })
  let finishRun, finishFirst
  const first = new Promise((resolve) => { finishFirst = resolve })
  const run = new Promise((resolve) => { finishRun = resolve })
  const launched = []
  const running = new Map()
  let watches = 0
  const card = (id, phase) => ({ id, phase, status: 'open', approvals: [], attempts: 0 })
  const options = { running, overrides: {
    config,
    epicWatch: { now: 0, gh: () => { watches++; return read } },
    slots: { tryAcquire: () => () => {} },
    collectBoard: async () => ({ columns: { intake: [], triage: [card('ep', 'triage')], planning: [], building: late && !launched.length ? [card('a', 'building')] : [card('a', 'building'), card('b', 'building')], review: [], done: [], canceled: [] } }),
    runPhase: (_, id) => { launched.push(id); return id === 'a' ? first : run },
  } }
  // The epic card waits for reconciliation; unrelated builds still respect the one-building limit.
  await import('../dist/core/single.js')
  const pass = tick(directory, options)
  try {
    await setImmediate()
    assert.equal(watches, 1)
    assert.deepEqual(launched, ['a'])
    finishFirst({ result: 'moved' })
    await setImmediate()
    assert.deepEqual(launched, ['a', 'b'], 'the second build does not wait for the remote read')
    assert.equal(readAutoState(directory, 'ep').ship.status, 'open')
    releasePr({ exit: 0, stderr: '', stdout: JSON.stringify({ state: 'MERGED', url }) })
    assert.deepEqual((await pass).started, ['a', 'b', 'ep'])
    assert.equal(readAutoState(directory, 'ep').ship.closePending, true)
    assert.deepEqual((await tick(directory, options)).started, [])
    assert.equal(watches, 1)
    assert.deepEqual(launched, ['a', 'b', 'ep'])
  } finally {
    releasePr({ exit: 0, stderr: '', stdout: JSON.stringify({ state: 'MERGED', url }) })
    finishFirst({ result: 'moved' })
    finishRun({ result: 'moved' })
    await pass
    await Promise.all([...running.values()].map((job) => job.promise))
  }
})
