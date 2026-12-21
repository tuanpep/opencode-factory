import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../dist/cli/factory.js'
import { GATES, MAX_RANGE_DAYS, computeStats, gateOf, formatStats, parseSince, percentile, readStats } from '../dist/core/stats.js'

const NOW = new Date('2026-12-19T12:00:00.000Z')
const at = (day, time = '10:00:00') => `2026-12-${day}T${time}.000Z`

const usage = (cost, input, output, tools, toolErrors) => ({ steps: 2, tools, toolErrors, cost, tokens: { input, output, reasoning: 1, cacheRead: 2, cacheWrite: 3 } })
const run = (id, issue, phase, day, minutes, extra = {}) => ({
  id: `run-2026121900000${id}-abcdef`,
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
  assert.deepEqual(stats.total.tools, { calls: 43, errors: 8, rate: 0.186 })
  assert.deepEqual(stats.groups.find((group) => group.key === 'building').tools, { calls: 30, errors: 7, rate: 0.2333 })
  assert.deepEqual(stats.groups.find((group) => group.key === 'review').tools, { calls: 3, errors: 0, rate: 0 })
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
    writeFileSync(join(state, 'runs.jsonl'), `${JSON.stringify({ ...runs[2], startedAt: recent(30), endedAt: recent(20) })}\n`)
    writeFileSync(join(state, 'events.jsonl'), '')
    writeFileSync(join(state, 'approvals.json'), '[]')
    const stats = readStats(dir, { since: parseSince('1d') })
    assert.equal(stats.total.runs.total, 1)
    const json = JSON.parse(await main(['stats', '--json', '--since', '1d', '--by', 'day', '--dir', dir], {}))
    assert.equal(json.by, 'day')
    assert.equal(json.total.runs.passed, 1)
    assert.match(await main(['stats', '--dir', dir], {}), /Factory stats, .* by phase/)
    await assert.rejects(main(['stats', '--by', 'week', '--dir', dir], {}), /--by must be phase or day/)
    await assert.rejects(main(['stats', '--since', 'never', '--dir', dir], {}), /since must look like/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
