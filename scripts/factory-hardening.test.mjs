import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { takeOverStaleLock, withBeadsLock } from '../dist/core/beads.js'
import { proposeHarness } from '../dist/core/harness.js'
import { writeJsonAtomic } from '../dist/core/json.js'
import { spawnGroup } from '../dist/core/process.js'
import { findMovedRefs, restoreRefs, snapshotRefs } from '../dist/core/refs.js'
import { findTampering, restoreApprovals, snapshotFactoryState } from '../dist/core/tamper.js'
import { createApiServer } from '../dist/core/web.js'
import { headlessActor } from '../dist/opencode/board.js'

const TOKEN = 'secret-token-0123456789'

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'factory-harden-'))
  execFileSync('git', ['init', '-q', dir])
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function send(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = ''
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, body: text, headers: res.headers }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

test('spawnGroup settles after a timeout even when an escaped grandchild holds its output open', { skip: process.platform === 'win32' }, async () => {
  // The child starts a grandchild in its own process group (so the group kill misses it) that inherits stdout.
  const script = `const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { detached: true, stdio: 'inherit' }); process.stderr.write('pid:' + c.pid + '\\n'); setTimeout(() => {}, 30000)`
  let output = ''
  const started = Date.now()
  const result = await spawnGroup([process.execPath, '-e', script], { cwd: tmpdir(), env: process.env, timeoutSeconds: 0.3, killGraceMs: 200, onOutput: (chunk) => { output += chunk } })
  const grandchild = Number(/pid:(\d+)/.exec(output)?.[1])
  try {
    assert.equal(result.timedOut, true)
    assert.ok(Date.now() - started < 10000, 'settled without waiting for the grandchild')
    assert.match(result.error ?? '', /did not release its output/)
  } finally {
    if (grandchild) try { process.kill(grandchild, 'SIGKILL') } catch {}
  }
})

test('a headless run fails closed: no issue named, another issue, or another phase', () => {
  const env = { FACTORY_RUN: 'run-20261219000000-abcdef', FACTORY_ISSUE: 'app-1', FACTORY_PHASE: 'triage' }
  assert.throws(() => headlessActor('ses', 'app-1', 'factory-run-triage', { FACTORY_RUN: env.FACTORY_RUN }), /names no issue/)
  assert.throws(() => headlessActor('ses', 'app-2', 'factory-run-triage', env), /cannot act on app-2/)
  assert.throws(() => headlessActor('ses', 'app-1', 'factory-run-triage', env, 'review'), /triage phase; it cannot end review/)
  assert.equal(headlessActor('ses', 'app-1', 'factory-run-triage', env, 'triage').session, env.FACTORY_RUN)
  assert.equal(headlessActor('ses', 'app-9', 'factory', {}).session, 'ses', 'outside a run nothing changes')
})

test('the CLI refuses issue actions in a run that names no issue', async () => {
  const { main } = await import('../dist/cli/factory.js')
  await assert.rejects(main(['report', 'app-1', 'building', 'review', '--reason', 'x'], { ...process.env, FACTORY_RUN: 'run-x', FACTORY_ISSUE: '' }), /names no issue/)
})

test('a stale Beads lock is taken over once, and a lock taken by another process is never released by us', () => {
  const { dir, cleanup } = repo()
  try {
    const lock = join(dir, '.git', 'factory', 'beads.lock')
    mkdirSync(join(dir, '.git', 'factory'), { recursive: true })
    writeFileSync(lock, '999999999')
    assert.equal(withBeadsLock(dir, () => readFileSync(lock, 'utf8')), String(process.pid), 'a dead holder is replaced')
    assert.equal(existsSync(lock), false, 'our lock is released')

    // This call outlives the stale limit and another process takes the lock over: we must leave theirs alone.
    withBeadsLock(dir, () => writeFileSync(lock, '12345'))
    assert.equal(readFileSync(lock, 'utf8'), '12345')

    takeOverStaleLock(lock)
    assert.equal(existsSync(lock), false)
    assert.deepEqual(readdirSync(join(dir, '.git', 'factory')).filter((name) => name.includes('.stale.')), [], 'nothing left behind')
    takeOverStaleLock(lock) // a missing lock is fine
  } finally {
    cleanup()
  }
})

test('the harness library refuses a .factory that is a symlink', { skip: process.platform === 'win32' }, () => {
  const { dir, cleanup } = repo()
  const outside = mkdtempSync(join(tmpdir(), 'factory-outside-'))
  try {
    symlinkSync(outside, join(dir, '.factory'))
    assert.throws(() => proposeHarness(dir, { id: 'x', domain: 'workflow', diagnosis: 'd', scope: 'invariant', index: 1, files: [{ path: 'factory.md', body: 'b\n' }] }), /not a folder in the checkout/)
    assert.deepEqual(readdirSync(outside), [], 'nothing was written through the link')
  } finally {
    cleanup()
    rmSync(outside, { recursive: true, force: true })
  }
})

test('writeJsonAtomic leaves no temporary file behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-json-'))
  try {
    writeJsonAtomic(join(dir, 'a.json'), { a: 1 })
    writeJsonAtomic(join(dir, 'a.json'), { a: 2 })
    assert.deepEqual(readdirSync(dir), ['a.json'])
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'a.json'), 'utf8')), { a: 2 })
    mkdirSync(join(dir, 'b.json'))
    assert.throws(() => writeJsonAtomic(join(dir, 'b.json'), {}))
    assert.deepEqual(readdirSync(dir).sort(), ['a.json', 'b.json'], 'a failed rename cleans up')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the API sends nosniff, refuses a malformed path and method, and has no old board routes', async () => {
  const { dir, cleanup } = repo()
  const web = createApiServer(dir, { port: 0, token: TOKEN, overrides: { collectBoard: async () => ({ columns: {}, approvals: [], problems: [], runs: [] }) } })
  await web.listen()
  const port = Number(new URL(web.url).port)
  try {
    const bad = await send(port, { path: `/api/v1/issues/%E0%A4%A?token=${TOKEN}` })
    assert.equal(bad.status, 400, 'a malformed escape is a bad request, not a server error')
    assert.equal(bad.headers['x-content-type-options'], 'nosniff')
    const api = await send(port, { path: `/api/v1/health?token=${TOKEN}` })
    assert.equal(api.headers['x-content-type-options'], 'nosniff')
    assert.equal((await send(port, { path: `/issue/x?token=${TOKEN}` })).status, 404)
    assert.equal((await send(port, { method: 'POST', path: '/decide', body: `token=${TOKEN}` })).status, 405)
  } finally {
    web.server.close()
    cleanup()
  }
})

// A run of app-1 in building with a fake runner. Factory state lives in <repo>/.git/factory.
async function tamperRun(agent) {
  const { runPhase } = await import('../dist/core/runner.js')
  const { parseFactoryConfig } = await import('../dist/core/config.js')
  const r = repo()
  const state = join(r.dir, '.git', 'factory')
  mkdirSync(state, { recursive: true })
  const { appendFactoryEvent } = await import('../dist/core/state.js')
  const config = parseFactoryConfig('{"test": ["npm", "test", "{test}"], "runner": {"command": ["x", "{prompt}"]}}')
  // An approved plan, so the building readiness check lets the run start.
  appendFactoryEvent(r.dir, { at: new Date().toISOString(), issue: 'app-1', session: 's', agent: 'factory', source: 'cli', phase: 'planning', outcome: 'advance', to: 'building' })
  const show = async () => ({ id: 'app-1', title: 'T', status: 'open', labels: ['factory:building'], description: 'd' })
  const spawn = async (_runner, invocation) => {
    await agent({ dir: r.dir, state, env: invocation.env })
    return { exit: 0, timedOut: false }
  }
  const run = await runPhase(r.dir, 'app-1', { runSlot: 'held', overrides: { config, show, spawn, gitStatus: () => '' } })
  return { run, r, state }
}

test('an overlapping snapshot recognizes an approval restore as a Factory write', async (t) => {
  const { dir, cleanup } = repo()
  t.after(cleanup)
  const state = join(dir, '.git', 'factory')
  mkdirSync(state, { recursive: true })
  const path = join(state, 'approvals.json')
  writeFileSync(path, '[]\n')
  const original = snapshotFactoryState(dir)
  writeFileSync(path, '[{"status":"approved"}]\n')
  const overlapping = snapshotFactoryState(dir)
  restoreApprovals(dir, original)
  assert.equal(readFileSync(path, 'utf8'), '[]\n')
  assert.deepEqual(await findTampering(dir, overlapping, { retries: 0 }), [])
})

test('an overlapping snapshot recognizes a Git ref restore as a Factory move', (t) => {
  const { dir, cleanup } = repo()
  t.after(cleanup)
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  const commit = (message) => git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', message)
  commit('original')
  git('branch', 'protected')
  commit('new')
  const ref = 'refs/heads/protected'
  const original = git('rev-parse', ref)
  const moved = git('rev-parse', 'HEAD')
  git('update-ref', ref, moved)
  const overlapping = snapshotRefs(dir)
  assert.ok(overlapping)
  assert.deepEqual(restoreRefs(dir, [{ ref, before: original, after: moved }]), [])
  assert.equal(git('rev-parse', ref), original)
  assert.deepEqual(findMovedRefs(dir, overlapping).moved, [])
})

test('a run that rewrites approvals.json is recorded as tampered and the file is restored', async () => {
  const pending = [{ id: 'app-1.advance.aaa', status: 'pending', requestedAt: 'x', actor: {}, extra: {}, report: { issue: 'app-1', phase: 'planning', outcome: 'advance' } }]
  const { run, r, state } = await tamperRun(({ state }) => {
    // Written before the run by a person, then forged by the agent.
    writeFileSync(join(state, 'approvals.json'), JSON.stringify(pending.map((item) => ({ ...item, status: 'approved' }))))
  })
  try {
    assert.equal(run.result, 'tampered')
    assert.match(run.error, /approvals\.json/)
    assert.equal(existsSync(join(state, 'approvals.json')), true)
    assert.doesNotMatch(readFileSync(join(state, 'approvals.json'), 'utf8'), /approved/)
    const events = readFileSync(join(state, 'events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(events.at(-1).outcome, 'tampered')
    assert.deepEqual(events.at(-1).files, ['approvals.json'])
    const { failedAttempts } = await import('../dist/core/runner.js')
    assert.ok(failedAttempts(r.dir, 'app-1', 'building') >= 99, 'the issue is held for a person')
  } finally {
    r.cleanup()
  }
})

test('a run that truncates events.jsonl or forges a receipt is caught', async () => {
  const seeded = repo()
  try {
    const { runPhase } = await import('../dist/core/runner.js')
    const { parseFactoryConfig } = await import('../dist/core/config.js')
    const dir = join(seeded.dir, '.git', 'factory')
    mkdirSync(dir, { recursive: true })
    // app-1's approved plan lets the building readiness check pass; the truncating run removes it, so seed again.
    const seed = () => writeFileSync(join(dir, 'events.jsonl'), `${JSON.stringify({ issue: 'app-0', outcome: 'advance' })}\n${JSON.stringify({ issue: 'app-1', phase: 'planning', outcome: 'advance', to: 'building' })}\n`)
    seed()
    const config = parseFactoryConfig('{"test": ["npm", "test", "{test}"], "runner": {"command": ["x", "{prompt}"]}}')
    const gitStatus = () => ''
    const show = async () => ({ id: 'app-1', title: 'T', status: 'open', labels: ['factory:building'], description: 'd' })
    const truncate = await runPhase(seeded.dir, 'app-1', { runSlot: 'held', overrides: { config, show, gitStatus, spawn: async () => { writeFileSync(join(dir, 'events.jsonl'), ''); return { exit: 0, timedOut: false } } } })
    assert.equal(truncate.result, 'tampered')
    assert.match(truncate.error, /events\.jsonl/)
    seed()
    const forge = await runPhase(seeded.dir, 'app-1', { runSlot: 'held', overrides: { config, show, gitStatus, spawn: async () => { mkdirSync(join(dir, 'receipts'), { recursive: true }); writeFileSync(join(dir, 'receipts', 'app-1.fix.json'), '{"verdict":"fixed"}'); return { exit: 0, timedOut: false } } } })
    assert.equal(forge.result, 'tampered')
    assert.match(forge.error, /receipts\/app-1\.fix\.json/)
  } finally {
    seeded.cleanup()
  }
})

test('an honest run that writes through Factory writers and reports is not tampering', async () => {
  const { requestApproval, readApprovals } = await import('../dist/core/approvals.js')
  const { appendFactoryEvent } = await import('../dist/core/state.js')
  const { recordStateWrite } = await import('../dist/core/state.js')
  const { run, r, state } = await tamperRun(({ dir, env, state }) => {
    process.env.FACTORY_RUN = env.FACTORY_RUN
    try {
      requestApproval(dir, { report: { issue: 'app-1', phase: 'building', outcome: 'review' } })
      mkdirSync(join(state, 'receipts'), { recursive: true })
      writeFileSync(join(state, 'receipts', 'app-1.repro.json'), '{"verdict":"failing"}')
      recordStateWrite(dir, 'receipts/app-1.repro.json')
      appendFactoryEvent(dir, { at: new Date().toISOString(), issue: 'app-1', session: env.FACTORY_RUN, phase: 'building', outcome: 'review', to: 'review', status: 'applied' })
    } finally {
      delete process.env.FACTORY_RUN
    }
  })
  try {
    assert.equal(run.result, 'moved')
    assert.equal(existsSync(join(state, 'writes.jsonl')), true)
    assert.equal(readApprovals(r.dir).length, 1)
  } finally {
    r.cleanup()
  }
})

test('the approver directory: default location, safety checks, and a file added during a run is tampering', async () => {
  const { approverDir, approverFingerprint, checkApproverDir, ensureApproverDir } = await import('../dist/core/approver.js')
  const { chmodSync, mkdtempSync: tmp, statSync } = await import('node:fs')
  assert.equal(approverDir({ FACTORY_APPROVER_DIR: '/x/a' }), (await import('node:path')).resolve('/x/a'))
  if (process.platform !== 'win32') {
    assert.equal(approverDir({ XDG_CONFIG_HOME: '/x/cfg' }), '/x/cfg/opencode-factory/approver')
    assert.equal(approverDir({ HOME: '/h' }), '/h/.config/opencode-factory/approver')
  }
  const base = tmp(join(tmpdir(), 'factory-approver-'))
  const r = repo()
  const saved = process.env.FACTORY_APPROVER_DIR
  try {
    const good = ensureApproverDir({ FACTORY_APPROVER_DIR: join(base, 'good') })
    assert.equal(checkApproverDir(good, { repoToplevel: r.dir, worktreeRoot: join(r.dir, '..', 'wt') }), undefined)
    assert.equal(checkApproverDir(join(base, 'missing')), undefined)
    if (process.platform !== 'win32') {
      assert.equal(statSync(good).mode & 0o777, 0o700)
      const loose = join(base, 'loose')
      mkdirSync(loose, { mode: 0o700 })
      chmodSync(loose, 0o770)
      assert.match(checkApproverDir(loose), /writable by group or others/)
      const link = join(base, 'link')
      symlinkSync(good, link)
      assert.match(checkApproverDir(link), /symlink/)
    }
    const inside = join(r.dir, 'approver')
    mkdirSync(inside, { mode: 0o700 })
    assert.match(checkApproverDir(inside, { repoToplevel: r.dir }), /inside/)
    assert.match(checkApproverDir(inside), /Git work tree/)
    const wt = join(base, 'wt')
    mkdirSync(join(wt, 'x'), { recursive: true, mode: 0o700 })
    assert.match(checkApproverDir(join(wt, 'x'), { repoToplevel: r.dir, worktreeRoot: wt }), /inside/)
    // Fingerprint changes with a file, and contents are never in the snapshot.
    const before = approverFingerprint(good)
    writeFileSync(join(good, 'k'), 'secret-value')
    assert.notEqual(approverFingerprint(good), before)
    // A file added during a run is tampering; one present and unchanged is not.
    process.env.FACTORY_APPROVER_DIR = good
    const first = await tamperRun(() => {})
    assert.equal(first.run.result !== 'tampered', true)
    first.r.cleanup()
    const second = await tamperRun(() => writeFileSync(join(good, 'added'), 'x'))
    assert.equal(second.run.result, 'tampered')
    assert.match(second.run.error, /approver\/added/)
    assert.doesNotMatch(JSON.stringify(second.run), /secret-value/)
    second.r.cleanup()
  } finally {
    if (saved === undefined) delete process.env.FACTORY_APPROVER_DIR
    else process.env.FACTORY_APPROVER_DIR = saved
    rmSync(base, { recursive: true, force: true })
    r.cleanup()
  }
})
