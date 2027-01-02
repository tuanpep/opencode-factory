import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../dist/cli/factory.js'
import { GATES, MAX_RANGE_DAYS, computeStats, gateOf, formatStats, parseSince, percentile, readStats } from '../dist/core/stats.js'
import { createApiServer } from '../dist/core/web.js'

const NOW = new Date('2026-12-19T12:00:00.000Z')
const at = (day, time = '10:00:00') => `2026-12-${day}T${time}.000Z`

const usage = (cost, input, output, tools, toolErrors) => ({ steps: 2, tools, toolErrors, cost, tokens: { input, output, reasoning: 1, cacheRead: 2, cacheWrite: 3 } })
const run = (id, issue, phase, day, minutes, extra = {}) => ({
  id: `run-202612190000${String(id).padStart(2, '0')}-abcdef`,
  issue,
  phase,
  runner: 'session',
  startedAt: at(day, '10:00:00'),
  endedAt: new Date(Date.parse(at(day, '10:00:00')) + minutes * 60_000).toISOString(),
  exit: 0,
  timedOut: false,
  result: 'moved',
  log: 'l',
  ...extra,
})

// Fixed runs over three days. Building takes 10, 20, 30 and 40 minutes.
const runs = [
  run(1, 'app-1', 'triage', '17', 2, { usage: usage(0.01, 100, 10, 4, 0) }),
  run(2, 'app-1', 'planning', '17', 4, { result: 'pending-approval', usage: usage(0.02, 200, 20, 6, 1) }),
  run(3, 'app-1', 'building', '18', 10, { usage: usage(0.1, 1000, 100, 10, 2) }),
  run(4, 'app-1', 'review', '18', 3, { usage: usage(0.03, 300, 30, 3, 0) }),
  run(5, 'app-1', 'building', '18', 20, { result: 'no-outcome', exit: 1, usage: usage(0.2, 2000, 200, 20, 5) }),
  run(6, 'app-2', 'building', '19', 30, { result: 'no-outcome', timedOut: true }),
  run(7, 'app-2', 'building', '19', 40, { result: 'no-outcome', exit: 0 }),
  run(8, 'app-2', 'building', '19', 5, { result: 'no-outcome', transient: true }),
  run(9, 'app-3', 'building', '19', 6, { result: 'no-outcome', transient: true, interrupted: true }),
  run(0, 'app-old', 'building', '01', 1),
]

const ev = (day, time, issue, phase, to, extra = {}) => ({ at: at(day, time), issue, phase, outcome: 'x', to, ...extra })
const events = [
  ev('16', '09:00:00', 'app-1', 'intake', 'triage'),
  ev('17', '10:00:00', 'app-1', 'triage', 'planning'),
  ev('17', '11:00:00', 'app-1', 'planning', 'planning', { status: 'pending' }),
  ev('17', '12:00:00', 'app-1', 'planning', 'building'),
  ev('18', '10:00:00', 'app-1', 'review', 'building'),
  ev('18', '15:00:00', 'app-1', 'review', 'done'),
  ev('17', '08:00:00', 'app-2', 'intake', 'triage'),
  ev('18', '08:00:00', 'app-2', 'review', 'building'),
  ev('19', '08:00:00', 'app-2', 'review', 'done'),
  ev('18', '09:00:00', 'app-2', 'review', 'building', { status: 'rejected' }),
]

const approvals = [
  { id: 'a1', status: 'approved', requestedAt: at('17', '10:00:00'), decidedAt: at('17', '10:10:00'), actor: {}, extra: {}, report: {} },
  { id: 'a2', status: 'approved', requestedAt: at('18', '10:00:00'), decidedAt: at('18', '11:00:00'), actor: {}, extra: {}, report: {} },
  { id: 'a3', status: 'rejected', requestedAt: at('18', '12:00:00'), decidedAt: at('18', '12:30:00'), actor: {}, extra: {}, report: {} },
  { id: 'a4', status: 'pending', requestedAt: at('19', '09:00:00'), actor: {}, extra: {}, report: {} },
  { id: 'a5', status: 'approved', requestedAt: at('01', '10:00:00'), decidedAt: at('01', '10:30:00'), actor: {}, extra: {}, report: {} },
]

const since = new Date('2026-12-16T00:00:00.000Z')

const recoveryAt = (time) => at('19', `10:${time}`)
const retry = (id, issue, start, end, extra = {}) => run(id, issue, 'building', '19', 1, {
  startedAt: recoveryAt(start), endedAt: recoveryAt(end), ...extra,
})
const failure = { result: 'no-outcome', timedOut: true }
const requested = { result: 'pending-approval' }
const entry = (issue, time = '00:00') => ev('19', `10:${time}`, issue, 'planning', 'building')
const recoveryStats = (runs, events, start = '00:00', end = '30:00') => computeStats({ runs, events, approvals: [] }, {
  since: new Date(recoveryAt(start)), until: new Date(recoveryAt(end)),
})
const recoveryRow = (cause, unresolved, count, totalSeconds, p50, p90) => ({
  cause, unresolved, recoverySeconds: { count, p50, p90, totalSeconds },
})

test('operational recovery uses primary runs in one visit, grouped by the first failure cause', () => {
  const first = retry(10, 'a', '01:00', '02:00', failure)
  const moved = retry(12, 'a', '07:00', '09:00', { to: 'review' })
  const left = ev('19', '10:08:00', 'a', 'building', 'review', { session: moved.id })
  const stats = recoveryStats([
    moved, first, { ...first, prev: 'different ledger link' },
    retry(11, 'a', '03:00', '04:00', { result: 'no-outcome', error: 'SQLITE_BUSY' }),
    retry(13, 'b', '01:00', '03:00', failure), retry(14, 'b', '04:00', '05:00', requested),
    retry(15, 'c', '01:00', '02:00', { result: 'tampered', timedOut: true }),
    retry(16, 'c', '08:00', '09:00', requested), // a different visit
    retry(17, 'd', '01:00', '02:00', { result: 'no-outcome', interrupted: true }),
    retry(18, 'd', '03:00', '04:00', { ...requested, phase: 'review' }), // another phase
    retry(18, 'a', '05:00', '06:00', { ...requested, id: 'advisory', log: 'a.shadow.log' }),
    retry(19, 'e', '01:00', '02:00', { result: 'no-outcome', error: 'SQLITE_BUSY' }),
    retry(20, 'e', '04:00', '06:00', requested),
    retry(21, 'f', '01:00', '02:00', { result: 'no-outcome' }),
  ], [
    ...['a', 'b', 'c', 'd', 'e', 'f'].map((issue) => entry(issue)), left, { ...left, prev: 'duplicate move' },
    ev('19', '10:03:00', 'c', 'building', 'review'), entry('c', '07:00'),
    ev('19', '10:02:30', 'a', 'building', 'review', { status: 'pending' }),
    ev('19', '10:03:00', 'a', 'building', 'review', { status: 'failed' }),
    ev('19', '10:05:00', 'a', 'building', 'review', { station: 'qualification' }),
    ev('19', '10:06:00', 'a', 'building', undefined, { source: 'shadow-review', outcome: 'passed' }),
  ])
  assert.deepEqual(stats.recovery, { incompleteRuns: 1, byCause: [
    recoveryRow('integrity', 1, 0, 0, null, null),
    recoveryRow('interrupted', 1, 0, 0, null, null),
    recoveryRow('timeout', 0, 2, 540, 120, 420), // 02→09 and 03→05, not 04→09
    recoveryRow('transient', 0, 1, 240, 240, 240),
    recoveryRow('unknown', 1, 0, 0, null, null),
  ] })
  const text = formatStats(stats)
  assert.match(text, /Operational recovery.*not human time/)
  assert.match(text, /timeout: 2 recovered, 0 unresolved; total 9m, p50 2m, p90 7m/)
  assert.match(text, /Incomplete run evidence: 1/)
})

test('a recorded primary report still ends recovery if the process dies after reporting', () => {
  const reported = retry(22, 'a', '03:00', '05:00', { ...requested, interrupted: true })
  const stats = recoveryStats([retry(21, 'a', '01:00', '02:00', failure), reported], [entry('a')])
  assert.deepEqual(stats.recovery.byCause, [recoveryRow('timeout', 0, 1, 180, 180, 180)])
})

test('intake can start the initial triage visit without an entry event', () => {
  const triage = { phase: 'triage' }
  const moved = retry(48, 'a', '03:00', '05:00', { ...triage, to: 'planning' })
  const exit = ev('19', '10:04:00', 'a', 'triage', 'planning', {
    session: moved.id, source: 'factory_report_outcome', outcome: 'advance',
  })
  const stats = recoveryStats([
    retry(46, 'a', '01:00', '02:00', { ...failure, ...triage }), moved,
    retry(49, 'a', '06:00', '07:00', { ...failure, ...triage }), // no implicit re-entry
    retry(50, 'b', '01:00', '02:00', failure), // no implicit building entry
  ], [exit])
  assert.deepEqual(stats.recovery, { incompleteRuns: 2, byCause: [recoveryRow('timeout', 0, 1, 180, 180, 180)] })
})

test('a pending primary report recovers even if its approval is decided before the run ends', () => {
  for (const status of ['pending', 'rejected', 'approved']) {
    const secondary = retry(53, 'a', '03:00', '06:00', status === 'pending' ? requested : {
      result: 'moved', ...(status === 'approved' ? { to: 'done' } : {}),
    })
    const pending = ev('19', '10:04:00', 'a', 'building', 'done', {
      session: secondary.id, source: 'factory_report_outcome', outcome: 'done', approval: 'a1', status: 'pending',
    })
    const decision = ev('19', '10:05:00', 'a', 'building', status === 'approved' ? 'done' : undefined, {
      session: secondary.id, source: status === 'approved' ? pending.source : 'approval', outcome: 'done', approval: 'a1',
      ...(status === 'approved' ? { approvedBy: 'person' } : { status: 'rejected' }),
    })
    const attempts = [retry(52, 'a', '01:00', '02:00', failure), secondary]
    assert.deepEqual(recoveryStats(attempts, [entry('a'), pending, { ...pending }, ...(status === 'pending' ? [] : [decision])]).recovery,
      { incompleteRuns: 0, byCause: [recoveryRow('timeout', 0, 1, 240, 240, 240)] }, status)
    if (status !== 'pending') {
      assert.deepEqual(recoveryStats(attempts, [entry('a'), decision]).recovery, { incompleteRuns: 1, byCause: [] }, status)
    }
  }
})

test('missing primary report records are incomplete in their source visit, not recoveries', () => {
  const move = ev('19', '10:04:00', 'a', 'building', 'review', {
    session: retry(54, 'a', '03:00', '05:00').id, source: 'factory_report_outcome', outcome: 'review',
  })
  const pending = ev('19', '10:04:00', 'b', 'building', 'done', {
    session: retry(55, 'b', '03:00', '05:00').id, source: 'factory_report_outcome', outcome: 'done', approval: 'b1', status: 'pending',
  })
  const sameTimeApproval = { ...pending, issue: 'e', session: retry(58, 'e', '03:00', '05:00').id, approval: 'e1' }
  const distractors = [
    { ...pending, issue: 'c', source: 'shadow-review' },
    { ...pending, issue: 'c', session: 'person' },
    { ...pending, issue: 'c', session: retry(56, 'c', '03:00', '05:00').id, source: 'approval', status: 'rejected', to: undefined },
    { ...move, issue: 'd', session: retry(57, 'd', '03:00', '05:00').id, approvedBy: 'person', approval: 'd1' },
  ]
  const stats = recoveryStats([
    ...['a', 'b', 'c', 'd', 'e'].map((issue, i) => retry(70 + i, issue, '01:00', '02:00', failure)),
    retry(64, 'a', '04:00', '05:00', { ...requested, phase: 'review' }),
    retry(65, 'a', '07:00', '08:00', requested), // re-entry cannot recover the missing move
    retry(66, 'b', '07:00', '08:00', requested), // cannot bypass the missing outcome
    retry(67, 'c', '07:00', '08:00', requested),
  ], [
    ...['a', 'b', 'c', 'd', 'e'].map((issue) => entry(issue)),
    move, { ...move }, pending, { ...pending }, entry('a', '06:00'), ...distractors,
    sameTimeApproval, { ...sameTimeApproval, status: undefined, approvedBy: 'person' },
  ])
  assert.deepEqual(stats.recovery, { incompleteRuns: 3, byCause: [recoveryRow('timeout', 1, 1, 360, 360, 360)] })
})

test('operational recovery uses inclusive failure-end and cutoff boundaries without restarting a pre-range streak', () => {
  const data = [
    retry(22, 'old', '00:00', '01:00', failure), retry(23, 'old', '02:00', '03:00', failure),
    retry(24, 'old', '03:00', '05:00', requested),
    retry(25, 'edge', '01:00', '02:00', failure), retry(26, 'edge', '02:00', '05:00', requested),
    retry(27, 'late', '02:00', '04:00', failure), retry(28, 'late', '04:00', '05:01', requested),
    retry(29, 'future', '03:00', '05:01', failure),
    retry(30, 'cutoff', '04:00', '05:00', failure),
    retry(31, 'tie', '01:00', '02:00', failure), retry(32, 'tie', '02:00', '02:00', requested),
    retry(45, 'manual', '01:00', '02:00', failure),
  ]
  const history = ['old', 'edge', 'late', 'future', 'cutoff', 'tie', 'manual'].map((issue) => entry(issue))
  history.push(ev('19', '10:03:00', 'manual', 'building', 'review', { session: 'person' }))
  assert.deepEqual(recoveryStats(data, history, '02:00', '05:00').recovery,
    { incompleteRuns: 0, byCause: [recoveryRow('timeout', 3, 2, 180, 0, 180)] })
})

test('operational recovery withholds pairs with ambiguous, unscoped, or invalid run evidence', () => {
  const duplicate = retry(33, 'a', '03:00', '04:00', requested)
  const missing = ev('19', '10:03:00', 'e', 'building', undefined, {
    session: retry(44, 'e', '01:00', '02:00').id, source: 'runner', outcome: 'no-outcome',
  })
  const stats = recoveryStats([
    retry(34, 'a', '01:00', '02:00', failure), duplicate, { ...duplicate, ...failure },
    retry(35, 'b', '01:00', '02:00', failure), retry(36, 'b', '03:00', '04:00', requested), // no visit entry
    retry(37, 'c', '01:00', '00:30', failure), retry(38, 'c', '02:00', '03:00', { ...failure, endedAt: 'bad' }),
    retry(39, 'd', '01:00', '05:00', failure), // ended after a departure
    retry(42, 'e', '01:00', '02:00', failure), retry(43, 'e', '04:00', '05:00', requested),
  ], [entry('a'), entry('c'), entry('d'), entry('e'), ev('19', '10:04:00', 'd', 'building', 'review'), missing, { ...missing }])
  assert.deepEqual(stats.recovery, { incompleteRuns: 7, byCause: [] })
  assert.equal(recoveryStats([], []).recovery, undefined)
})

test('diagnostics separate environment failures from unknown errors and withhold incomplete costs', () => {
  const env = run(10, 'app-2', 'building', '19', 1, { result: 'no-outcome', exit: 1, error: 'EPERM opening fixture' })
  const stats = computeStats({ runs: [...runs, env], events, approvals }, { since, now: NOW })
  assert.deepEqual(stats.diagnostics.failures, { unknown: 1, timeout: 1, missingOutcome: 1, infrastructure: 1, interrupted: 1, environment: 1 })
  assert.equal(stats.diagnostics.spendPerDone, null)
  assert.equal(stats.diagnostics.pendingAgeSeconds.p90, 10800)
  const priced = computeStats({ runs: runs.slice(0, 5), events, approvals }, { since, now: NOW })
  assert.equal(priced.diagnostics.spendPerDone, 0.18)
})

test('runs split by result, with transient and interrupted apart from failed', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  assert.equal(stats.by, 'phase')
  assert.deepEqual(stats.groups.map((group) => group.key), ['triage', 'planning', 'building', 'review'])
  assert.deepEqual(stats.total.runs, { total: 9, passed: 4, failed: 2, noOutcome: 1, transient: 1, interrupted: 1 }, 'the run before the range is left out')
  const building = stats.groups.find((group) => group.key === 'building')
  assert.deepEqual(building.runs, { total: 6, passed: 1, failed: 2, noOutcome: 1, transient: 1, interrupted: 1 })
  assert.equal(stats.groups.find((group) => group.key === 'planning').runs.passed, 1, 'a pending approval is a passed run')
})

test('durations are nearest-rank percentiles in seconds', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  const building = stats.groups.find((group) => group.key === 'building')
  // 10, 20, 30, 40, 5, 6 minutes: sorted 5, 6, 10, 20, 30, 40.
  assert.deepEqual(building.durationSeconds, { count: 6, p50: 600, p90: 2400 })
  assert.deepEqual(stats.groups.find((group) => group.key === 'triage').durationSeconds, { count: 1, p50: 120, p90: 120 })
  assert.equal(percentile([], 50), null)
  assert.equal(percentile([5], 90), 5)
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9)
})

test('cost, tokens, and the tool error rate sum the runs that recorded usage', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  assert.equal(stats.total.cost, 0.36)
  assert.deepEqual(stats.total.tokens, { input: 3600, output: 360, reasoning: 5, cacheRead: 10, cacheWrite: 15 })
  assert.deepEqual(stats.total.tools, { calls: 43, errors: 8, rate: 0.186, runs: 5 })
  assert.deepEqual(stats.groups.find((group) => group.key === 'building').tools, { calls: 30, errors: 7, rate: 0.2333, runs: 2 })
  assert.deepEqual(stats.groups.find((group) => group.key === 'review').tools, { calls: 3, errors: 0, rate: 0, runs: 1 })
})

test('grouping by day fills quiet days and keys by the UTC start day', () => {
  const stats = computeStats({ runs, events, approvals }, { since, by: 'day', now: NOW })
  assert.deepEqual(stats.groups.map((group) => [group.key, group.runs.total]), [['2026-12-16', 0], ['2026-12-17', 2], ['2026-12-18', 3], ['2026-12-19', 4]])
  assert.deepEqual(stats.groups[0].durationSeconds, { count: 0, p50: null, p90: null })
  assert.equal(stats.groups[2].cost, 0.33)
})

test('attempts per issue skip transient and interrupted runs', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  assert.deepEqual(stats.attempts, {
    issues: 2,
    total: 7,
    mean: 3.5,
    max: 5,
    top: [{ issue: 'app-1', attempts: 5 }, { issue: 'app-2', attempts: 2 }],
  })
})

test('rework counts review sent back to building, ignoring pending and rejected approvals', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  // Reviews: app-1 back (18th), app-1 done, app-2 back (18th), app-2 done.
  assert.deepEqual(stats.rework, { count: 2, reviews: 4, rate: 0.5, issues: ['app-1', 'app-2'] })
})

test('lead time runs from the first event to done, and human wait from request to decision', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  // app-1: 16th 09:00 to 18th 15:00 = 54h. app-2: 17th 08:00 to 19th 08:00 = 48h.
  assert.deepEqual(stats.leadTime, { count: 2, p50: 48 * 3600, p90: 54 * 3600 })
  // 10, 60, and 30 minutes decided in range; a5 is before the range; a4 is pending.
  assert.deepEqual(stats.humanWait, { count: 3, p50: 1800, p90: 3600, totalSeconds: 6000, pending: 1 })
})

const gated = (id, report, day, minutes, status = 'approved') => ({
  id,
  status,
  requestedAt: at(day, '10:00:00'),
  decidedAt: new Date(Date.parse(at(day, '10:00:00')) + minutes * 60_000).toISOString(),
  actor: {},
  extra: {},
  report,
})

test('waiting for a person is split by approval gate, with median, p90, and a per-day view', () => {
  const gateApprovals = [
    gated('g1', { phase: 'intake', outcome: 'advance', to: 'planning' }, '17', 10),
    gated('g2', { phase: 'intake', outcome: 'advance', to: 'planning' }, '18', 30),
    gated('g3', { phase: 'intake', outcome: 'advance', to: 'planning' }, '18', 50),
    gated('g4', { phase: 'planning', outcome: 'advance', to: 'building' }, '17', 60),
    gated('g5', { phase: 'review', outcome: 'approve', to: 'done' }, '19', 120),
    gated('g6', { phase: 'building', outcome: 'done', to: 'done' }, '18', 5),
    gated('g7', { phase: 'intake', outcome: 'cancel', to: 'canceled' }, '18', 15, 'rejected'),
    gated('g8', {}, '18', 99),
    gated('g9', { phase: 'intake', outcome: 'advance', to: 'planning' }, '01', 500),
    { id: 'g10', status: 'pending', requestedAt: at('19', '09:00:00'), actor: {}, extra: {}, report: { phase: 'review', outcome: 'approve', to: 'done' } },
  ]
  const stats = computeStats({ runs, events, approvals: gateApprovals }, { since, now: NOW })
  assert.deepEqual(stats.gateWait.map((item) => item.gate), [...GATES])
  const gate = (name) => stats.gateWait.find((item) => item.gate === name)
  // Intake waited 10, 30 and 50 minutes; the one before the range is left out.
  assert.deepEqual({ count: gate('intake').count, p50: gate('intake').p50, p90: gate('intake').p90, total: gate('intake').totalSeconds }, { count: 3, p50: 1800, p90: 3000, total: 5400 })
  assert.deepEqual(gate('intake').byDay, [{ day: '2026-12-17', count: 1, p50: 600, p90: 600 }, { day: '2026-12-18', count: 2, p50: 1800, p90: 3000 }])
  assert.deepEqual([gate('plan').count, gate('plan').p50], [1, 3600])
  assert.deepEqual([gate('review').count, gate('review').p90], [1, 7200], 'a pending approval has no wait yet')
  assert.deepEqual([gate('done').count, gate('done').p50], [1, 300])
  assert.deepEqual([gate('cancel').count, gate('cancel').p50], [1, 900])
  const none = computeStats({ runs, events, approvals }, { since, now: NOW })
  assert.ok(none.gateWait.every((item) => item.count === 0 && item.p50 === null && item.byDay.length === 0), 'approvals with no report fall in no gate')
  assert.equal(none.humanWait.count, 3, 'the overall wait is unchanged')
  assert.equal(gateOf({ report: { phase: 'building', outcome: 'review' } }), null)
  const text = formatStats(stats)
  assert.match(text, /Waiting by gate\s+approvals\s+p50\s+p90/)
  assert.match(text, /intake to planning\s+3\s+30m\s+50m/)
  assert.match(text, /review approval\s+1\s+2\.0h\s+2\.0h/)
})

test('cost per day and phase fills every day of the range', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  assert.deepEqual(stats.costByDayPhase, [
    { day: '2026-12-16', cost: { triage: 0, planning: 0, building: 0, review: 0 } },
    { day: '2026-12-17', cost: { triage: 0.01, planning: 0.02, building: 0, review: 0 } },
    { day: '2026-12-18', cost: { triage: 0, planning: 0, building: 0.3, review: 0.03 } },
    { day: '2026-12-19', cost: { triage: 0, planning: 0, building: 0, review: 0 } },
  ])
})

test('flow counts issues per phase at the end of each day', () => {
  const stats = computeStats({ runs, events, approvals }, { since, now: NOW })
  assert.deepEqual(stats.flow.map((entry) => entry.day), ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'])
  const pick = (index) => Object.fromEntries(Object.entries(stats.flow[index].counts).filter(([, count]) => count))
  assert.deepEqual(pick(0), { triage: 1 })
  assert.deepEqual(pick(1), { triage: 1, building: 1 }, 'app-1 moved on to building; app-2 entered triage')
  assert.deepEqual(pick(2), { building: 1, done: 1 })
  assert.deepEqual(pick(3), { done: 2 })
})

test('since parses relative and absolute times, and a range is capped at a year', () => {
  assert.equal(parseSince('7d', NOW).toISOString(), '2026-12-12T12:00:00.000Z')
  assert.equal(parseSince('36h', NOW).toISOString(), '2026-12-18T00:00:00.000Z')
  assert.equal(parseSince('2w', NOW).toISOString(), '2026-12-05T12:00:00.000Z')
  assert.equal(parseSince(undefined, NOW).toISOString(), '2026-12-12T12:00:00.000Z')
  assert.equal(parseSince('2026-12-01', NOW).toISOString(), '2026-12-01T00:00:00.000Z')
  assert.throws(() => parseSince('last week', NOW), /since must look like/)
  const long = computeStats({ runs: [], events: [], approvals: [] }, { since: new Date('2000-01-01'), by: 'day', now: NOW })
  assert.equal(long.groups.length, MAX_RANGE_DAYS + 1)
})

test('empty state files give zeros, and the text report names every figure', () => {
  const empty = computeStats({ runs: [], events: [], approvals: [] }, { since, now: NOW })
  assert.deepEqual(empty.groups, [])
  assert.equal(empty.total.runs.total, 0)
  assert.equal(empty.attempts.max, 0)
  assert.deepEqual(empty.rework, { count: 0, reviews: 0, rate: 0, issues: [] })
  const text = formatStats(computeStats({ runs, events, approvals }, { since, now: NOW }))
  assert.match(text, /building\s+6\s+1\s+2\s+1\s+1\s+1\s+10m\s+40m/)
  assert.match(text, /Rework: 2 of 4 reviews sent back to building \(50%\)/)
  assert.match(text, /Lead time to done: p50 48\.0h, p90 54\.0h over 2 issues/)
  assert.match(text, /Waiting for a person: .* over 3 approvals \(1 still pending\)/)
})

test('readStats and `factory stats` read the state files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-stats-'))
  try {
    execFileSync('git', ['init', '-q', dir])
    const state = join(dir, '.git', 'factory')
    mkdirSync(state, { recursive: true })
    const recent = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
    const history = [
      { ...retry(40, 'app-1', '00:00', '01:00', failure), startedAt: recent(40), endedAt: recent(30) },
      { ...retry(41, 'app-1', '00:00', '01:00', requested), startedAt: recent(25), endedAt: recent(20) },
    ]
    writeFileSync(join(state, 'runs.jsonl'), history.map((item) => JSON.stringify(item)).join('\n') + '\n')
    writeFileSync(join(state, 'events.jsonl'), `${JSON.stringify({ ...entry('app-1'), at: recent(50) })}\n`)
    writeFileSync(join(state, 'approvals.json'), '[]')
    const stats = readStats(dir, { since: parseSince('1d') })
    assert.equal(stats.total.runs.total, 2)
    const expected = { incompleteRuns: 0, byCause: [recoveryRow('timeout', 0, 1, 600, 600, 600)] }
    assert.deepEqual(stats.recovery, expected)
    const json = JSON.parse(await main(['stats', '--json', '--since', '1d', '--by', 'day', '--dir', dir], {}))
    assert.equal(json.by, 'day')
    assert.equal(json.total.runs.passed, 1)
    assert.deepEqual(json.recovery, expected)
    assert.match(await main(['stats', '--dir', dir], {}), /timeout: 1 recovered, 0 unresolved; total 10m/)
    const token = 'stats-fixture'
    const web = createApiServer(dir, { port: 0, host: '127.0.0.1', token })
    try {
      await web.listen()
      const response = await fetch(`${web.url}/api/v1/stats?since=1d`, { headers: { Authorization: `Bearer ${token}`, Connection: 'close' } })
      assert.equal(response.status, 200)
      assert.deepEqual((await response.json()).recovery, expected)
    } finally {
      web.server.close()
    }
    await assert.rejects(main(['stats', '--by', 'week', '--dir', dir], {}), /--by must be phase or day/)
    await assert.rejects(main(['stats', '--since', 'never', '--dir', dir], {}), /since must look like/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the report shows the cached share of model input and tool calls per run', () => {
  const at = { runner: 'opencode', exit: 0, timedOut: false, result: 'moved', log: '', phase: 'building', startedAt: '2026-12-19T10:00:00.000Z', endedAt: '2026-12-19T10:05:00.000Z' }
  const tokens = { input: 100, output: 50, reasoning: 0, cacheRead: 800, cacheWrite: 100 }
  const runs = [
    { ...at, id: 'r1', issue: 'a', usage: { cost: 1, tools: 30, toolErrors: 0, tokens } },
    { ...at, id: 'r2', issue: 'b', usage: { cost: 1, tools: 10, toolErrors: 0, tokens } },
    { ...at, id: 'r3', issue: 'c' }, // no usage recorded: not part of the average
  ]
  const text = formatStats(computeStats({ runs, events: [], approvals: [] }, { since: new Date('2026-12-19T00:00:00.000Z'), now: new Date('2026-12-20T00:00:00.000Z') }))
  assert.match(text, /cached +calls\/run +tool errors/)
  assert.match(text, /^all .* 80% +20 +0\/40$/m)
  assert.match(formatStats(computeStats({ runs: [], events: [], approvals: [] }, { since: new Date('2026-12-19T00:00:00.000Z'), now: new Date('2026-12-20T00:00:00.000Z') })), /^all .* - +- +0\/0$/m)
})

test('checks before review are counted without changing rework, attempts or lead time', () => {
  const passed = (day, issue) => ({ at: at(day), issue, source: 'auto', station: 'verify', verdict: 'passed' })
  const failed = { at: at('18', '11:00:00'), issue: 'app-2', source: 'auto', phase: 'building', outcome: 'verify-failed', to: 'building' }
  const options = { since, now: NOW }
  const before = computeStats({ runs, events, approvals }, options)
  const stats = computeStats({ runs, events: [...events, passed('18', 'app-1'), passed('19', 'app-2'), failed, passed('01', 'app-old')], approvals }, options)
  assert.deepEqual(stats.checks, { passed: 2, failed: 1, issues: ['app-2'] })
  for (const key of ['rework', 'attempts', 'leadTime']) assert.deepEqual(stats[key], before[key])
  assert.match(formatStats(stats), /Checks before review: 2 passed, 1 failed \(app-2\)\. Each failure is a review that did not start, not a proven saving\./)
  assert.equal('checks' in before, false)
  assert.doesNotMatch(formatStats(before), /Checks before review/)
})
