import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readAutoState, releaseChild, startEpic } from '../dist/core/auto.js'
import { autoTick } from '../dist/core/auto/schedule.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { runSlotsAt } from '../dist/core/slots.js'
import { appendFactoryEvent, factoryStatePath, readFactoryEvents } from '../dist/core/state.js'
import { COMPLETE } from './factory-auto-fixtures.mjs'

async function fixture(t, children, max = 3, phaseLimits) {
  const root = mkdtempSync(join(tmpdir(), 'factory-schedule-'))
  const directory = join(root, 'repo')
  let drain = async () => {}
  t.after(async () => {
    await drain()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  const git = (...args) => execFileSync('git', args, { cwd: directory, timeout: 10_000 })
  execFileSync('git', ['init', '-q', '-b', 'main', directory], { timeout: 10_000 })
  git('config', 'user.name', 'Factory test')
  git('config', 'user.email', 'factory@example.invalid')
  git('commit', '-q', '--allow-empty', '-m', 'base')

  const issues = new Map([['ep', { id: 'ep', issue_type: 'epic', status: 'open' }], ...children.map(({ id, ...fields }) => [id,
    { id, parent: 'ep', issue_type: 'task', title: id, status: 'open', labels: [], ...fields, description: `${fields.description ?? id}${COMPLETE}` }])])
  const get = (id) => {
    const issue = issues.get(id)
    assert.ok(issue, `unknown issue ${id}`)
    return issue
  }
  const list = () => [...issues.values()].filter((issue) => issue.parent === 'ep').map((issue) => structuredClone(issue))
  const claims = []
  const beads = {
    children: list,
    ready: () => list().filter((issue) => issue.status === 'open' && !issue.assignee), // deliberately stale on blockers
    show: (_dir, id) => structuredClone(get(id)),
    claimAs: (_dir, id, actor) => {
      claims.push(id)
      Object.assign(get(id), { status: 'in_progress', assignee: actor })
    },
    addLabel: (_dir, id, label) => get(id).labels.push(label),
    removeLabel: (_dir, id, label) => { get(id).labels = get(id).labels.filter((item) => item !== label) },
    swarm: () => ({ epic_id: 'ep', swarmable: true, total_issues: children.length, max_parallelism: max }),
  }
  const config = parseFactoryConfig(JSON.stringify({ autoApprove: true, autoConcurrency: max, runner: { command: ['unused', '{prompt}'] }, integrate: ['unused'], phaseLimits }), { requireTest: false })
  const calls = []
  const finish = new Map()
  const lines = []
  const checks = []
  let clock = Date.UTC(2026, 0, 1)
  const now = () => new Date(clock)
  const state = await startEpic(directory, 'ep', { approvedBy: 'tester', config, beads, now })
  const rt = {
    directory, toplevel: directory, epic: 'ep', config, beads, state, now,
    slots: runSlotsAt(join(root, 'slots'), max, now), log: (line) => lines.push(line),
    running: new Map(), queue: [], noted: new Set(), wake: () => {},
    runPhase: (_dir, id) => new Promise((resolve) => {
      calls.push(id)
      finish.set(id, () => resolve({ result: 'no-outcome' }))
    }),
    runCommand: async (command) => {
      checks.push(command)
      return { exit: 0, output: '' }
    },
  }
  const stop = async (id) => {
    finish.get(id)()
    await rt.running.get(id)
    finish.delete(id)
  }
  drain = async () => {
    for (const resolve of finish.values()) resolve()
    await Promise.allSettled([...rt.running.values(), rt.merging])
  }
  return { rt, get, calls, claims, checks, lines, stop, advance: (ms) => { clock += ms } }
}

test('new work and resumed phases share overlap and exclusivity admission', async (t) => {
  const { rt, get, calls, stop } = await fixture(t, [
    { id: 'ep.1', description: 'Files: src/a.ts' },
    { id: 'ep.2', description: 'Files: src/b.ts' },
    { id: 'ep.3', description: 'Files: src/a.ts' },
    { id: 'ep.4', description: 'Files: package-lock.json' },
  ])
  await autoTick(rt)
  assert.deepEqual(calls, ['ep.1', 'ep.2'])
  await stop('ep.2')
  get('ep.2').description = 'Files: src/**'
  get('ep.2').labels = ['factory:review']
  await autoTick(rt)
  assert.deepEqual(calls, ['ep.1', 'ep.2'], 'overlapping retry and new work both wait; exclusive child also waits')

  get('ep.1').labels = ['factory:triage']
  await stop('ep.1')
  await autoTick(rt)
  assert.deepEqual(calls, ['ep.1', 'ep.2', 'ep.2'])
  await stop('ep.2')
  get('ep.2').description = 'Files: package-lock.json'
  get('ep.1').dependencies = [{ id: 'ep.4', type: 'blocks', status: 'open' }]
  await autoTick(rt)
  assert.deepEqual(calls, ['ep.1', 'ep.2', 'ep.2', 'ep.2'], 'exclusive retry starts alone')
  assert.deepEqual([...rt.running.keys()], ['ep.2'])
})

test('explicit release resumes only the inspected advisory hold', async (t) => {
  const id = 'ep.1'
  const { rt, get, calls, stop, advance } = await fixture(t, [{ id, description: 'Files: a.txt' }])
  await autoTick(rt)
  await stop(id)
  get(id).labels = ['factory:review']
  const pause = run => writeFileSync(factoryStatePath(rt.directory, 'runs.jsonl'), JSON.stringify({
    id: run, issue: id, phase: 'review', startedAt: rt.now().toISOString(), result: 'tampered', advisoryHold: true,
  }) + '\n', { flag: 'a' })
  pause('first')
  await autoTick(rt)
  assert.ok(rt.state.children[id].hold)
  advance(1000)
  await releaseChild(rt.directory, rt.epic, id, { beads: rt.beads, now: rt.now, resume: false })
  await autoTick(rt)
  assert.deepEqual(calls, [id, id])
  await stop(id)
  pause('second')
  await autoTick(rt)
  assert.ok(rt.state.children[id].hold)
  assert.deepEqual(calls, [id, id])
})

test('phase limits bound Auto retries without changing the auto-return budget', async (t) => {
  const { rt, get, calls, stop } = await fixture(t, [
    { id: 'ep.1', description: 'Files: src/a.ts' },
    { id: 'ep.2', description: 'Files: src/b.ts' },
    { id: 'ep.3', description: 'Files: src/c.ts' },
  ], 3, { review: { maxAttempts: 1 }, planning: { maxAttempts: 1 } })
  await autoTick(rt)
  assert.deepEqual(calls, ['ep.1', 'ep.2', 'ep.3'])
  for (const id of calls) await stop(id)
  get('ep.1').labels = ['factory:review']
  get('ep.3').labels = ['factory:planning']
  rt.state.children['ep.3'].autoReturns = 1
  const failure = (issue, phase) => ({ issue, phase, startedAt: rt.now().toISOString(), result: 'no-outcome' })
  writeFileSync(factoryStatePath(rt.directory, 'runs.jsonl'), [failure('ep.1', 'review'), failure('ep.2', 'building')].map(run => JSON.stringify(run)).join('\n') + '\n')
  await autoTick(rt)
  assert.match(rt.state.children['ep.1'].hold, /1 review run\(s\) ended without an outcome/)
  assert.deepEqual(calls, ['ep.1', 'ep.2', 'ep.3', 'ep.2'])
  assert.equal(rt.state.children['ep.3'].autoReturns, 2)
  assert.deepEqual(get('ep.3').labels, ['factory:building'])
})

test('launch rechecks fresh blockers even after ready selection and after claiming', async (t) => {
  const { rt, get, calls, claims } = await fixture(t, [
    { id: 'ep.1', description: 'Files: a.txt' },
    { id: 'ep.2', description: 'Files: b.txt' },
  ])
  const show = rt.beads.show
  rt.beads.show = (dir, id) => id === 'ep.2'
    ? { ...show(dir, id), dependencies: [{ depends_on_id: 'ep.1', dependency_type: 'blocks', status: get('ep.1').status }] }
    : show(dir, id)
  const claim = rt.beads.claimAs
  rt.beads.claimAs = (...args) => {
    claim(...args)
    get('ep.1').deps = ['ep.2']
  }
  await autoTick(rt)
  assert.deepEqual(claims, ['ep.1'])
  assert.deepEqual(calls, [])
  assert.equal(rt.slots.holders().length, 0, 'setup without launch releases its slot')
  await autoTick(rt)
  assert.deepEqual(calls, [], 'a resumed tracked phase still waits')

  get('ep.1').deps = []
  get('ep.1').dependencies = [{ id: 'ep', type: 'parent-child', status: 'open' }]
  get('ep').dependencies = [{ id: 'ep.2', type: 'blocks', status: 'open' }]
  await autoTick(rt)
  assert.deepEqual(calls, [], 'resumed phases also wait for an epic blocker')
  get('ep').dependencies[0].status = 'closed'
  await autoTick(rt)
  assert.deepEqual(calls, ['ep.1'], 'a non-blocking relation does not prevent launch')
})

test('runner admission awaits a fresh async Beads read and releases the slot on a phase change', async (t) => {
  const id = 'ep.1'
  const { rt, get, calls } = await fixture(t, [{ id }], 1)
  const show = rt.beads.show
  let finishRead
  let reads = 0
  rt.beads.show = async (directory, issue) => {
    if (issue === id && ++reads === 3) await new Promise((resolve) => { finishRead = resolve })
    return show(directory, issue)
  }
  rt.runPhase = async (directory, issue, { overrides }) => {
    await overrides.show(directory, issue)
    calls.push(issue)
    return { result: 'no-outcome' }
  }

  await autoTick(rt)
  try {
    assert.equal(reads, 3, 'selection, post-claim, then a separate runner read')
    assert.equal(rt.running.has(id), true)
    assert.equal(rt.slots.holders().length, 1)
    get(id).labels = ['factory:review']
  } finally { finishRead?.() }
  await rt.running.get(id)
  assert.deepEqual(calls, [], 'the changed phase must not run under the building admission')
  assert.equal(rt.slots.holders().length, 0)
})

test('pending operations prevent speculative admission and a closed child keeps its recovery hold', async (t) => {
  const { rt, claims, calls, get } = await fixture(t, [{ id: 'ep.1' }, { id: 'ep.2' }])
  rt.state.shipFixIntent = { operation: 'unknown' }
  assert.equal((await autoTick(rt)).waiting, true)
  delete rt.state.shipFixIntent
  rt.state.mergeIntent = { issue: 'ep.1', oldTip: 'old', newTip: 'new' }
  get('ep.1').status = 'closed'
  const owner = { issue: 'ep.1', branch: 'factory-work/ep.1' }
  rt.state.children[owner.issue] = owner
  assert.equal((await autoTick(rt)).waiting, true)
  assert.match(owner.hold, /moved unexpectedly/)
  assert.equal((await autoTick(rt)).waiting, true)
  assert.match(owner.hold, /moved unexpectedly/)
  assert.deepEqual(claims, [])
  assert.deepEqual(calls, [])
})

test('merge queue preserves order and first ready time across multiple machine slot misses', async (t) => {
  const { rt, get, checks, lines, stop, advance } = await fixture(t, [{ id: 'ep.1' }, { id: 'ep.2', description: 'Files: a.txt' }], 1)
  await autoTick(rt)
  await stop('ep.1')
  get('ep.1').labels = ['factory:review']
  // A blocked review consumes no slot and will become merge-ready on a later tick.
  get('ep.1').dependencies = [{ id: 'ep.2', status: 'open' }]
  await autoTick(rt)
  writeFileSync(join(rt.state.children['ep.2'].worktree, 'a.txt'), 'new\n')
  await stop('ep.2')
  Object.assign(get('ep.2'), { status: 'closed', labels: ['factory:done'] })
  const free = rt.slots.tryAcquire('outside')
  assert.ok(free)
  for (let pass = 0; pass < 2; pass++) {
    // A second child becomes eligible while the first is still waiting.
    if (pass === 1) Object.assign(get('ep.1'), { status: 'closed', labels: ['factory:done'] })
    assert.equal((await autoTick(rt)).waiting, false)
    await rt.merging
    assert.deepEqual(rt.queue, pass === 0 ? ['ep.2'] : ['ep.2', 'ep.1'])
    advance(250)
  }
  assert.equal(checks.length, 0)
  free()
  await autoTick(rt)
  await rt.merging
  assert.equal(checks.length, 1)
  assert.deepEqual(lines.filter((line) => line.includes('merge queue')), [
    'ep.2: merge queue slot miss; waitMs=0 slotMisses=1.',
    'ep.2: merge queue slot miss; waitMs=250 slotMisses=2.',
    'ep.2: merge queue attempt; waitMs=500 slotMisses=2.',
  ])
})

test('review budget holds on the second rejection, survives restart and grants bounded rework on explicit release', async (t) => {
  const id = 'ep.1'
  const { rt, get, calls, stop, advance } = await fixture(t, [{ id }, { id: 'ep.2', dependencies: ['ep.1'] }])
  const verdict = (blocking) => parseVerdict({ issue: id, verdict: 'request-changes', reason: 'Not ready.', blocking: [blocking], followUps: ['Unrelated cleanup'] })
  const move = (report, extra) => moveIssue(rt.directory, report, { beads: rt.beads, now: rt.now, actor: { agent: 'factory-run-review' }, extra })
  const reject = async (blocking) => {
    const { report, extra } = verdict(blocking)
    await move(report, extra)
  }
  const readyForReview = () => move(parseReport({ issue: id, phase: 'building', outcome: 'review', reason: 'Ready.', summary: 'Resolved with test replay.' }))
  const prompt = (phase, options) => options.overrides.buildPrompt({ phase, directory: options.workdir, events: readFactoryEvents(rt.directory) })

  // Earlier ownership of the same issue must not consume its budget.
  get(id).labels = ['factory:review']
  await reject('stale blocker')
  get(id).labels = []
  advance(1)
  await autoTick(rt)
  await stop(id)
  await readyForReview()
  const run = rt.runPhase
  const prompts = []
  rt.runPhase = (...args) => {
    prompts.push(prompt(rt.beads.show(rt.directory, args[1]).labels[0].slice(8), args[2]))
    return run(...args)
  }
  await autoTick(rt)
  await stop(id)
  assert.doesNotMatch(prompts.at(-1), /Focused re-review/)
  assert.match(prompts.at(-1), /## Engineering principles/)
  assert.match(prompts.at(-1), /Never reuse approval for changed intent/)
  await reject('src/a.ts:1: wrong result')
  await autoTick(rt)
  await stop(id)
  await readyForReview()
  for (let i = 0; i < 7; i++) appendFactoryEvent(rt.directory, { issue: id, source: 'test', outcome: 'noise' })
  await autoTick(rt)
  const secondReview = prompts.at(-1)
  await stop(id)
  await reject('src/a.ts:2: regression still present')

  rt.state = readAutoState(rt.directory, rt.epic)
  rt.noted = new Set()
  get('ep.2').dependencies = []
  await autoTick(rt)
  assert.match(rt.state.children[id].hold ?? '', /review budget exhausted.*2\/2/i)
  assert.equal(rt.state.children[id].holdKind, 'review-budget')
  assert.deepEqual(calls, [id, id, id, id, 'ep.2'], 'only the independent child starts on exhaustion')
  assert.deepEqual(get(id).labels, ['factory:building'], 'exhaustion neither approves nor moves the rejected child')
  assert.match(secondReview, /Focused re-review/)
  assert.match(secondReview, /wrong result/)
  assert.match(secondReview, /Resolved with test replay/)
  assert.match(secondReview, /regressions/)
  assert.match(secondReview, /current diff/)
  assert.match(secondReview, /git diff/)
  await stop('ep.2')
  get('ep.2').dependencies = [id]
  rt.state = readAutoState(rt.directory, rt.epic)
  assert.equal((await autoTick(rt)).waiting, true)
  await releaseChild(rt.directory, rt.epic, id, { beads: rt.beads, now: rt.now, resume: false })
  await autoTick(rt)
  assert.equal(calls.at(-1), id)
  assert.equal(rt.state.children[id].hold, undefined)
  assert.match(prompts.at(-1), /regression still present/)
  await stop(id)

  // These are the existing merge queue's synthetic pending-approval and closed/done send-backs.
  for (const [phase, source] of [['review', 'factory_record_review_verdict'], ['done', 'auto']]) {
    appendFactoryEvent(rt.directory, { at: rt.now().toISOString(), issue: id, source, session: 'auto', agent: 'factory-auto', phase, outcome: 'request-changes', to: 'building' })
  }
  for (let round = 1; round <= 2; round++) {
    await readyForReview()
    await autoTick(rt)
    assert.ok(rt.running.has(id), 'merge send-backs do not consume the fresh review budget')
    if (round === 1) assert.doesNotMatch(prompts.at(-1), /Focused re-review/, 'a merge send-back gets a fresh full review')
    await stop(id)
    await reject(`new blocker ${round}`)
    rt.state = readAutoState(rt.directory, rt.epic)
    await autoTick(rt)
    if (round === 1) await stop(id)
  }
  assert.match(rt.state.children[id].hold ?? '', /review budget exhausted.*2\/2/i)
  assert.equal(rt.running.has(id), false)
})
