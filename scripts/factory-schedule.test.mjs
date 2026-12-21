import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startEpic } from '../dist/core/auto.js'
import { autoTick } from '../dist/core/auto/schedule.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { runSlotsAt } from '../dist/core/slots.js'

async function fixture(t, children, max = 3) {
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
    { id, parent: 'ep', issue_type: 'task', title: id, status: 'open', labels: [], ...fields }])])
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
  const config = parseFactoryConfig(JSON.stringify({ autoApprove: true, autoConcurrency: max, runner: { command: ['unused', '{prompt}'] }, integrate: ['unused'] }), { requireTest: false })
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

test('merge queue preserves the first ready time across multiple machine slot misses', async (t) => {
  const { rt, get, checks, lines, stop, advance } = await fixture(t, [{ id: 'ep.1', description: 'Files: a.txt' }], 1)
  await autoTick(rt)
  writeFileSync(join(rt.state.children['ep.1'].worktree, 'a.txt'), 'new\n')
  await stop('ep.1')
  get('ep.1').status = 'closed'
  get('ep.1').labels = ['factory:done']
  const free = rt.slots.tryAcquire('outside')
  assert.ok(free)
  for (let pass = 0; pass < 2; pass++) {
    assert.equal((await autoTick(rt)).waiting, false)
    await rt.merging
    advance(250)
  }
  assert.equal(checks.length, 0)
  free()
  await autoTick(rt)
  await rt.merging
  assert.equal(checks.length, 1)
  assert.deepEqual(lines.filter((line) => line.includes('merge queue')), [
    'ep.1: merge queue slot miss; waitMs=0 slotMisses=1.',
    'ep.1: merge queue slot miss; waitMs=250 slotMisses=2.',
    'ep.1: merge queue attempt; waitMs=500 slotMisses=2.',
  ])
})
