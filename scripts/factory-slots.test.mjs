import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runDaemon, tick } from '../dist/core/daemon.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { collectCapacity } from '../dist/core/monitor.js'
import { DEFAULT_MAX_RUNS, describeRunSlots, maxRunsFrom, runSlotsAt, runSlotsDirFrom, slotUsage } from '../dist/core/slots.js'

const tempDir = () => mkdtempSync(join(tmpdir(), 'factory-slots-test-'))

test('the run-slot pool hands out at most max slots and frees them', () => {
  const dir = tempDir()
  try {
    const slots = runSlotsAt(dir, 2)
    const a = slots.tryAcquire('a')
    const b = slots.tryAcquire('b')
    assert.ok(a && b)
    assert.equal(slots.tryAcquire('c'), undefined, 'a third run waits')
    assert.deepEqual(slots.holders().map((holder) => holder.owner), ['a', 'b'])
    assert.match(describeRunSlots(slots), /2 of 2 busy: a \(process \d+\), b/)
    a()
    a()
    const c = slots.tryAcquire('c')
    assert.ok(c, 'a freed slot is reused')
    assert.equal(slots.holders().length, 2)
    b()
    c()
    assert.equal(slots.holders().length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a slot left by a dead process is taken over, and its old release leaves the new holder alone', () => {
  const dir = tempDir()
  try {
    const slots = runSlotsAt(dir, 1)
    writeFileSync(join(dir, '1.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, owner: 'crashed', at: '' }))
    assert.equal(slots.holders().length, 0, 'a dead holder does not count')
    const release = slots.tryAcquire('mine')
    assert.ok(release)
    writeFileSync(join(dir, '1.lock'), JSON.stringify({ pid: process.pid, owner: 'someone else', at: '' }))
    release()
    assert.equal(slots.holders()[0]?.owner, 'someone else')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the limit comes from maxRuns in factory.json, FACTORY_MAX_RUNS overrides it, and the pool location from the environment', () => {
  assert.equal(maxRunsFrom({}), DEFAULT_MAX_RUNS)
  assert.equal(maxRunsFrom({}, 4), 4, 'maxRuns from factory.json')
  assert.equal(maxRunsFrom({ FACTORY_MAX_RUNS: '5' }, 4), 5, 'the environment overrides it on one machine')
  assert.equal(parseFactoryConfig('{}', { requireTest: false }).maxRuns, DEFAULT_MAX_RUNS)
  assert.equal(parseFactoryConfig('{"maxRuns": 6}', { requireTest: false }).maxRuns, 6)
  assert.throws(() => parseFactoryConfig('{"maxRuns": 0}', { requireTest: false }), /maxRuns/)
  assert.throws(() => parseFactoryConfig('{"maxRuns": 65}', { requireTest: false }), /maxRuns/)
  assert.throws(() => maxRunsFrom({ FACTORY_MAX_RUNS: '0' }), /FACTORY_MAX_RUNS must be a whole number/)
  assert.throws(() => maxRunsFrom({ FACTORY_MAX_RUNS: 'lots' }), /FACTORY_MAX_RUNS/)
  assert.equal(runSlotsDirFrom({ FACTORY_SLOTS_DIR: '/x/slots' }), '/x/slots')
  assert.equal(runSlotsDirFrom({ XDG_STATE_HOME: '/state' }), join('/state', 'opencode-factory', 'run-slots'))
})

test('the daemon starts no more runs than the machine has free slots, and frees them when runs end', async () => {
  const dir = tempDir()
  try {
    const slots = runSlotsAt(dir, 2)
    const held = slots.tryAcquire('epic run')
    const card = (id, phase) => ({ id, phase, status: 'in_progress', approvals: [], attempts: 0 })
    const board = { columns: { intake: [], triage: [card('t1', 'triage'), card('t2', 'triage')], planning: [card('p', 'planning')], building: [], review: [], done: [], canceled: [] } }
    const finish = []
    const lines = []
    const running = new Map()
    const result = await tick('/unused', {
      running,
      log: (line) => lines.push(line),
      overrides: {
        config: parseFactoryConfig('{"runner": {"command": ["x", "{prompt}"]}, "concurrency": 4}', { requireTest: false }),
        collectBoard: async () => board,
        slots,
        runPhase: (directory, id, options) => {
          assert.equal(options.runSlot, 'held')
          return new Promise((resolve) => finish.push(() => resolve({ result: 'moved' })))
        },
      },
    })
    assert.deepEqual(result.started, ['t1'], 'one slot was free')
    assert.ok(lines.some((line) => /t2 waits for a run slot/.test(line)))
    finish[0]()
    await Promise.all([...running.values()].map((job) => job.promise))
    held()
    assert.equal(slots.holders().length, 0, 'the run freed its slot')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('slotUsage counts live holders against the limit and lists a stale holder apart', () => {
  const dir = tempDir()
  try {
    const slots = runSlotsAt(dir, 3)
    const free = slots.tryAcquire('app-1 building')
    assert.ok(free)
    writeFileSync(join(dir, '2.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, owner: 'crashed 1', at: '2026-12-19T00:00:00.000Z' }))
    const usage = slotUsage(slots)
    assert.equal(usage.limit, 3)
    assert.equal(usage.used, 1)
    assert.deepEqual(usage.holders.map((holder) => holder.owner), ['app-1 building'])
    assert.deepEqual(usage.stale.map((holder) => [holder.slot, holder.owner]), [[2, 'crashed 1']])
    free()
    assert.equal(slotUsage(slots).used, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('collectCapacity reports slots with the run holding each, epics, and the daemon', () => {
  const slotsDir = tempDir()
  const repo = tempDir()
  try {
    execFileSync('git', ['init', '-q', repo])
    const state = join(repo, '.git', 'factory')
    mkdirSync(join(state, 'runs'), { recursive: true })
    mkdirSync(join(state, 'auto'), { recursive: true })
    const run = { id: 'run-20261219000000-abcdef', issue: 'app-1', phase: 'building', startedAt: '2026-12-19T10:00:00.000Z', log: join(state, 'runs', 'x.log'), workdir: repo, pid: process.pid }
    writeFileSync(join(state, 'runs', 'app-1.active.json'), JSON.stringify(run))
    // Two epics: one with no process running it (stopped), one finished.
    const child = { issue: 'app-1', title: 'T', worktree: repo, branch: 'b', base: 'abc', slot: 1, claims: [], exclusive: false, mergeAttempts: 0, startedAt: '2026-12-19T09:00:00.000Z' }
    const epic = (id, status) => ({ epic: id, title: id, branch: `factory/${id}`, base: 'abc', baseRef: 'main', approvedBy: 'p', approvedAt: '2026-12-19T09:00:00.000Z', status, integration: 'i', planned: ['app-1'], children: { 'app-1': child } })
    writeFileSync(join(state, 'auto', 'ep-1.json'), JSON.stringify(epic('ep-1', 'running')))
    writeFileSync(join(state, 'auto', 'ep-2.json'), JSON.stringify(epic('ep-2', 'finished')))
    const env = { ...process.env, FACTORY_SLOTS_DIR: slotsDir, FACTORY_MAX_RUNS: '3' }
    const slots = runSlotsAt(slotsDir, 3)
    const release = slots.tryAcquire('ep-1/app-1 building')
    assert.ok(release)
    writeFileSync(join(slotsDir, '2.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, owner: 'crashed 1', at: '' }))

    const capacity = collectCapacity(repo, { env })
    assert.equal(capacity.slots.limit, 3)
    assert.equal(capacity.slots.used, 1)
    assert.equal(capacity.slots.holders.length, 1)
    assert.deepEqual([capacity.slots.holders[0].epic, capacity.slots.holders[0].issue, capacity.slots.holders[0].run], ['ep-1', 'app-1', run.id])
    assert.deepEqual(capacity.slots.stale.map((holder) => holder.owner), ['crashed 1'])
    assert.deepEqual(capacity.epics, { running: 0, stopped: 1, total: 2 })
    assert.deepEqual(capacity.daemon, { alive: false, pid: undefined })

    writeFileSync(join(state, 'daemon.pid'), `${process.pid}\n`)
    assert.deepEqual(collectCapacity(repo, { env }).daemon, { alive: true, pid: process.pid })
    writeFileSync(join(state, 'daemon.pid'), `${2 ** 22 + 12345}\n`)
    assert.deepEqual(collectCapacity(repo, { env }).daemon, { alive: false, pid: undefined })
    release()
  } finally {
    rmSync(slotsDir, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  }
})

test('a running daemon keeps a pid file that its exit removes, and a --once pass leaves none', async () => {
  const repo = tempDir()
  try {
    execFileSync('git', ['init', '-q', repo])
    const pidFile = join(repo, '.git', 'factory', 'daemon.pid')
    const overrides = {
      config: parseFactoryConfig('{"runner": {"command": ["x", "{prompt}"]}}', { requireTest: false }),
      collectBoard: async () => ({ columns: { intake: [], triage: [], planning: [], building: [], review: [], done: [], canceled: [] }, approvals: [], problems: [], runs: [] }),
    }
    mkdirSync(join(repo, '.git', 'factory'), { recursive: true })
    await runDaemon(repo, { once: true, log: () => {}, overrides })
    assert.equal(existsSync(pidFile), false)
    const controller = new AbortController()
    const daemon = runDaemon(repo, { intervalSeconds: 60, signal: controller.signal, log: () => {}, overrides })
    for (let n = 0; n < 50 && !existsSync(pidFile); n++) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(readFileSync(pidFile, 'utf8').trim(), String(process.pid))
    controller.abort()
    await daemon
    assert.equal(existsSync(pidFile), false)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
