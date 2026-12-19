import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { tick } from '../dist/core/daemon.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { DEFAULT_MAX_RUNS, describeRunSlots, maxRunsFrom, runSlotsAt, runSlotsDirFrom } from '../dist/core/slots.js'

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
