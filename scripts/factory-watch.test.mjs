import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tick, collectBoard } from '../dist/core/daemon.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { observeEpic, setEpicWatch, readAutoState } from '../dist/core/auto.js'
import { saveAutoState, epicApprovalScope } from '../dist/core/auto/epic-state.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { mustGit } from '../dist/core/worktree.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-watch-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mustGit(dir, ['init', '-q'])
  commitPolicy(dir, '{"ship":true}')
  const config = parseFactoryConfig('{"ship":true}', { requireTest: false })
  saveAutoState(dir, { epic: 'ep', status: 'finished', branch: 'factory/ep', baseRef: 'main', approvedAt: 'now', approvedShipping: JSON.stringify(config),
    ship: { status: 'open', remote: 'origin', branch: 'factory/ep', base: 'main', pr: { number: 7, url: 'https://example.invalid/pull/7' } } })
  return { dir, config }
}

function commitPolicy(dir, policy) {
  writeFileSync(join(dir, 'factory.json'), policy)
  mustGit(dir, ['add', 'factory.json'])
  mustGit(dir, ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'policy'])
}

test('legacy approvals retain the default review budget but not a changed policy', async (t) => {
  const { dir, config } = fixture(t)
  const { maxReviewRounds, ...legacy } = config
  const state = readAutoState(dir, 'ep')
  state.approvedShipping = JSON.stringify(legacy)
  saveAutoState(dir, state)
  const scope = (policy) => epicApprovalScope({ title: 'test' }, policy, 'base', 'main')
  assert.equal(scope(config), scope(legacy))
  assert.notEqual(scope({ ...config, maxReviewRounds: 3 }), scope(legacy))
  setEpicWatch(dir, 'ep', 1, 0)
  const gh = () => ({ exit: 0, stdout: JSON.stringify({ state: 'MERGED', url: state.ship.pr.url }) })
  assert.equal(await observeEpic(dir, 'ep', { ...config, maxReviewRounds: 3 }, { now: 0, gh }), false)
  assert.equal(await observeEpic(dir, 'ep', config, { now: 0, gh }), true)
  assert.equal(readAutoState(dir, 'ep').ship.status, 'merged')
})

test('daemon tick closes recorded merges after shipping is disabled', async (t) => {
  const { dir, config } = fixture(t)
  setEpicWatch(dir, 'ep', 1, 0)
  const gh = async () => ({ exit: 0, stderr: '', stdout: '{"state":"MERGED","url":"https://example.invalid/pull/7"}' })
  await observeEpic(dir, 'ep', config, { now: 0, gh })
  commitPolicy(dir, '{}')
  const beads = { show: () => ({ status: 'closed' }) }
  await tick(dir, { overrides: { collectBoard: () => collectBoard(dir, { events: [], runs: [], show: beads.show }), epicWatch: { beads } } })
  assert.equal(readAutoState(dir, 'ep').ship.closePending, false)
})

test('watch registration refuses changed or disabled committed shipping', (t) => {
  const { dir } = fixture(t)
  for (const policy of ['{"ship":{"remote":"other"}}', '{}']) {
    commitPolicy(dir, policy)
    assert.throws(() => setEpicWatch(dir, 'ep', 1), /policy/)
  }
})

test('daemon watch survives restart and reconciles one manual merge without pushing', async (t) => {
  const { dir, config } = fixture(t)
  const calls = []
  let closed = false
  const gh = (args) => {
    calls.push(args.slice(0, 3))
    return { exit: 0, stdout: '{"state":"MERGED","url":"https://example.invalid/pull/7"}', stderr: '' }
  }
  const beads = { show: () => ({ status: closed ? 'closed' : 'open' }), close: () => { assert.equal(closed, false); closed = true } }
  setEpicWatch(dir, 'ep', 1, 100)
  const wake = (now) => observeEpic(dir, 'ep', config, { gh, beads, now })
  assert.deepEqual(await Promise.all([wake(100), wake(100)]), [true, false])
  assert.equal(await wake(200), false)
  assert.equal(readAutoState(dir, 'ep').ship.closePending, true)
  assert.equal(await wake(60100), true)
  assert.equal(closed, true)
  assert.equal(await wake(120100), false)
  assert.deepEqual(calls, [['pr', 'view', 'https://example.invalid/pull/7']])
})

test('daemon watch refuses legacy approval and does not adopt a response for another PR', async (t) => {
  const { dir, config } = fixture(t)
  const state = readAutoState(dir, 'ep')
  delete state.approvedShipping
  saveAutoState(dir, state)
  assert.throws(() => setEpicWatch(dir, 'ep', 1, 0), /approval/i)
  state.approvedShipping = JSON.stringify(config)
  saveAutoState(dir, state)
  setEpicWatch(dir, 'ep', 1, 0)
  const gh = async () => ({ exit: 0, stderr: '', stdout: JSON.stringify({ state: 'MERGED', url: 'https://elsewhere.invalid/pull/7' }) })
  await assert.rejects(observeEpic(dir, 'ep', config, { now: 0, gh }), /URL/i)
  assert.deepEqual(readAutoState(dir, 'ep'), state)
})

test('operator stop during a daemon read prevents closure and cannot be undone by the stale tick', async (t) => {
  const { dir, config } = fixture(t)
  setEpicWatch(dir, 'ep', 1, 0)
  const gh = async () => {
    setEpicWatch(dir, 'ep', 0, 1)
    setEpicWatch(dir, 'ep', -1, 2)
    return { exit: 0, stderr: '', stdout: '{"state":"MERGED","url":"https://example.invalid/pull/7"}' }
  }
  assert.equal(await observeEpic(dir, 'ep', config, { now: 0, gh }), false)
  assert.equal(readAutoState(dir, 'ep').ship.status, 'open')
  assert.equal(await observeEpic(dir, 'ep', config, { now: 60000, gh: () => assert.fail('watch restarted') }), false)
})

test('operator stop while checking pending closure prevents the Beads write', async (t) => {
  const { dir, config } = fixture(t)
  setEpicWatch(dir, 'ep', 1, 0)
  const gh = async () => ({ exit: 0, stderr: '', stdout: '{"state":"MERGED","url":"https://example.invalid/pull/7"}' })
  assert.equal(await observeEpic(dir, 'ep', config, { now: 0, gh }), true)
  const beads = {
    show: async () => { setEpicWatch(dir, 'ep', 0, 60000); return { status: 'open' } },
    close: () => assert.fail('closure was stopped before the write'),
  }
  assert.equal(await observeEpic(dir, 'ep', config, { now: 60000, beads, gh: () => assert.fail('expired remote read') }), false)
  assert.equal(readAutoState(dir, 'ep').ship.closePending, true)
})

test('watch does not wake after expiry, a policy change or operator stop', async (t) => {
  const { dir, config } = fixture(t)
  const gh = () => assert.fail('unexpected remote call')
  setEpicWatch(dir, 'ep', 1, 0)
  assert.equal(await observeEpic(dir, 'ep', config, { now: 60000, gh }), false)
  assert.equal(await observeEpic(dir, 'ep', { ...config, autoApprove: true }, { now: 1, gh }), false)
  setEpicWatch(dir, 'ep', 0)
  assert.equal(await observeEpic(dir, 'ep', config, { now: 2, gh }), false)
  assert.throws(() => setEpicWatch(dir, 'ep', 1), /operator stop/)
  setEpicWatch(dir, 'ep', -1)
  assert.equal(await observeEpic(dir, 'ep', config, { now: 3, gh }), false)
})
