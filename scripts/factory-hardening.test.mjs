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
import { createWebBoard } from '../dist/core/web.js'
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

test('the web board sends nosniff, refuses bad encodings and large bodies', async () => {
  const { dir, cleanup } = repo()
  const web = createWebBoard(dir, { port: 0, token: TOKEN, overrides: { collectBoard: async () => ({ columns: {}, approvals: [], problems: [], runs: [] }) } })
  await web.listen()
  const port = Number(new URL(web.url).port)
  try {
    const page = await send(port, { path: `/issue/%E0%A4%A?token=${TOKEN}` })
    assert.equal(page.status, 400, 'a malformed escape is a bad request, not a server error')
    assert.equal(page.headers['x-content-type-options'], 'nosniff')
    const api = await send(port, { path: `/api/v1/health?token=${TOKEN}` })
    assert.equal(api.headers['x-content-type-options'], 'nosniff')

    const big = `token=${TOKEN}&note=${'é'.repeat(5000)}` // 10 KB in bytes, 5 KB in characters
    const posted = await send(port, { method: 'POST', path: '/decide', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(big) }, body: big })
    assert.equal(posted.status, 413)
  } finally {
    web.server.close()
    cleanup()
  }
})
