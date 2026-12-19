import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { cachedBeadsShow, runBeadsRead } from '../dist/core/beads.js'
import { collectBoard } from '../dist/core/daemon.js'
import { appendFactoryEvent, factoryStatePath, readFactoryEvents, readJsonLinesCached } from '../dist/core/state.js'
import { readRuns } from '../dist/core/runner.js'

test('collectBoard issues parallel show calls', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-board-parallel-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: directory })
    const events = Array.from({ length: 8 }, (_, index) => ({ issue: `p-${index}`, at: new Date().toISOString() }))
    let peak = 0
    let concurrent = 0
    const show = async (_dir, key) => {
      concurrent++
      peak = Math.max(peak, concurrent)
      await new Promise((resolve) => setTimeout(resolve, 25))
      concurrent--
      return { id: key, title: key, labels: ['factory:triage'], status: 'open' }
    }
    const started = Date.now()
    await collectBoard(directory, { show, events, runs: [] })
    const elapsed = Date.now() - started
    assert.ok(peak > 1, 'expected parallel show calls')
    assert.ok(elapsed < 120, `expected ~25ms parallel, got ${elapsed}ms`)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('cachedBeadsShow reuses a fresh show within the TTL', async () => {
  let calls = 0
  const show = async (_directory, key) => {
    calls++
    return { id: key, title: key, labels: ['factory:triage'], status: 'open' }
  }
  const cached = cachedBeadsShow(show, 10_000)
  await cached('/repo', 'a')
  await cached('/repo', 'a')
  assert.equal(calls, 1)
})

test('readFactoryEvents avoids rereading when the file is unchanged', () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-events-cache-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: directory })
    appendFactoryEvent(directory, { issue: 'x-1', at: new Date().toISOString(), phase: 'triage', outcome: 'advance' })
    const first = readFactoryEvents(directory)
    const second = readFactoryEvents(directory)
    assert.deepEqual(second, first)
    appendFactoryEvent(directory, { issue: 'x-2', at: new Date().toISOString(), phase: 'triage', outcome: 'advance' })
    const third = readFactoryEvents(directory)
    assert.equal(third.length, first.length + 1)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
test('the state root resolves once per directory and the runs log parses only when it changes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-state-cache-'))
  try {
    assert.throws(() => factoryStatePath(directory, 'x'), /Git checkout/)
    execFileSync('git', ['init', '-q'], { cwd: directory })
    // A failed lookup is not cached: the checkout created afterwards is found.
    const path = factoryStatePath(directory, 'runs.jsonl')
    assert.equal(factoryStatePath(directory, 'runs.jsonl'), path)
    assert.deepEqual(readRuns(directory), [])
    mkdirSync(join(path, '..'), { recursive: true })
    appendFileSync(path, `${JSON.stringify({ issue: 'a' })}\n`)
    const first = readRuns(directory)
    assert.equal(first.length, 1)
    assert.equal(readRuns(directory), first, 'an unchanged log is not parsed again')
    appendFileSync(path, `${JSON.stringify({ issue: 'b' })}\n`)
    assert.deepEqual(readJsonLinesCached(path).map((run) => run.issue), ['a', 'b'])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('the non-blocking Beads read refuses write commands', async () => {
  await assert.rejects(runBeadsRead('.', ['close', 'x']), /not a read/)
})
