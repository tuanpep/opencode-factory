import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readSettings, saveSettings, settingsFromForm } from '../dist/core/settings.js'
import { readFactoryConfig, uncommittedConfigNote, withConfigNote } from '../dist/core/config.js'
import { createWebBoard } from '../dist/core/web.js'

const TOKEN = 'settings-token-0123456789'
const noop = async () => {}
const beads = { show: async (_dir, id) => ({ id, title: id, status: 'open', labels: [] }), children: async () => [], swarm: async () => ({ ready_fronts: [] }), ready: async () => [], isReady: async () => true, claim: noop, claimAs: noop, addLabel: noop, removeLabel: noop, close: noop, reopen: noop }

function repo(config) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-settings-'))
  const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
  run('init', '-q', '-b', 'main')
  run('config', 'user.name', 'Test')
  run('config', 'user.email', 'test@example.com')
  run('config', 'commit.gpgsign', 'false')
  writeFileSync(join(dir, 'README.md'), 'hi\n')
  if (config !== undefined) writeFileSync(join(dir, 'factory.json'), typeof config === 'string' ? config : `${JSON.stringify(config, null, 2)}\n`)
  run('add', '.')
  run('commit', '-q', '-m', 'init')
  return { dir, run, head: () => run('rev-parse', 'HEAD').trim(), committed: () => JSON.parse(run('show', 'HEAD:factory.json')), cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function serve(dir) {
  const web = createWebBoard(dir, { port: 0, token: TOKEN, pollSeconds: 60, overrides: { beads, collectBoard: async () => ({ columns: {}, approvals: [], runs: [], problems: [] }) } })
  await web.listen()
  const port = Number(new URL(web.url).port)
  const call = (method, path, form) =>
    new Promise((resolve, reject) => {
      const body = form ? new URLSearchParams({ token: TOKEN, ...form }).toString() : undefined
      const req = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...(body ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
        let text = ''
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
      })
      req.on('error', reject)
      req.end(body)
    })
  return { web, call, close: () => new Promise((resolve) => web.server.close(resolve)) }
}

// The fields the settings form posts for a config, as a browser would send them.
const formFor = (base, extra = {}) => ({ base, test: 'npm\ntest\n--\n{test}', concurrency: '', maxRuns: '', runner: 'opencode', ...extra })

test('settings page shows the committed config and its defaults', async () => {
  const { dir, cleanup } = repo({ test: ['npm', 'test', '--', '{test}'], maxRuns: 4, runner: 'opencode' })
  const { call, close } = await serve(dir)
  try {
    assert.equal((await call('GET', '/settings')).status, 403)
    const page = await call('GET', `/settings?token=${TOKEN}`)
    assert.equal(page.status, 200)
    assert.match(page.text, /<h1>Settings<\/h1>/)
    assert.match(page.text, /name="maxRuns"[^>]*value="4"/)
    assert.match(page.text, /<option value="opencode" selected>/)
    assert.match(page.text, /on branch <code>main<\/code>/)
    // Outside #live, so a live refresh never wipes what someone is typing.
    assert.doesNotMatch(page.text, /id="live"/)
    assert.match(page.text, /href="\/settings\?token=/)
  } finally {
    await close()
    cleanup()
  }
})

test('saving the form commits factory.json and keeps keys the form does not know', async () => {
  const { dir, run, head, committed, cleanup } = repo({ test: ['npm', 'test', '--', '{test}'], maxRuns: 4, runner: 'opencode', custom: { keep: true } })
  const { call, close } = await serve(dir)
  try {
    const before = head()
    const { base } = readSettings(dir)
    const response = await call('POST', '/settings', formFor(base, { back: '/settings', concurrency: '3', autoApprove: 'on', guardedPaths: 'secrets/**\n', ship: 'on', 'ship.autoMerge': 'squash', 'ship.deleteBranch': 'on' }))
    assert.equal(response.status, 303, response.text)
    assert.match(response.headers.location, /^\/settings\?token=.*flash=Saved/)
    assert.notEqual(head(), before)
    assert.match(run('log', '-1', '--format=%s'), /chore\(factory\): update factory.json from the web board/)
    assert.equal(run('show', '--name-only', '--format=', 'HEAD').trim(), 'factory.json')
    const config = committed()
    assert.deepEqual(config.custom, { keep: true })
    assert.equal(config.concurrency, 3)
    assert.equal(config.maxRuns, undefined, 'a blank field drops the key, so the default applies')
    assert.equal(config.autoApprove, true)
    assert.deepEqual(config.guardedPaths, ['secrets/**'])
    assert.deepEqual(config.ship, { pr: 'ready', autoMerge: 'squash', remote: 'origin', deleteBranch: true, requireChecks: false })
    assert.equal(run('status', '--porcelain').trim(), '')
  } finally {
    await close()
    cleanup()
  }
})

test('an invalid value, a stale page, or uncommitted edits are refused without a commit', async () => {
  const { dir, head, cleanup } = repo({ test: ['npm', 'test', '--', '{test}'] })
  const { call, close } = await serve(dir)
  try {
    const before = head()
    const { base } = readSettings(dir)
    const bad = await call('POST', '/settings', formFor(base, { concurrency: '99' }))
    assert.equal(bad.status, 409)
    assert.match(bad.text, /concurrency must be an integer from 1 to 8/)
    const noTestSlot = await call('POST', '/settings', formFor(base, { test: 'npm\ntest' }))
    assert.match(noTestSlot.text, /must contain \{test\} exactly once/)
    const stale = await call('POST', '/settings', formFor('0000000000000000000000000000000000000000'))
    assert.match(stale.text, /changed at HEAD since this page loaded/)
    writeFileSync(join(dir, 'factory.json'), '{"test":["x","{test}"],"maxRuns":9}\n')
    const dirty = await call('POST', '/settings', formFor(base))
    assert.match(dirty.text, /uncommitted changes/)
    assert.equal(readFileSync(join(dir, 'factory.json'), 'utf8'), '{"test":["x","{test}"],"maxRuns":9}\n', 'a person\'s edit is left alone')
    assert.equal(head(), before)
  } finally {
    await close()
    cleanup()
  }
})

test('the JSON editor creates factory.json when none is committed', async () => {
  const { dir, committed, cleanup } = repo(undefined)
  const { call, close } = await serve(dir)
  try {
    const page = await call('GET', `/settings?token=${TOKEN}`)
    assert.match(page.text, /not committed yet/)
    const response = await call('POST', '/settings/json', { base: 'none', back: '/settings', json: '{"test":["npm","test","--","{test}"],"stuckMinutes":5}' })
    assert.equal(response.status, 303, response.text)
    assert.deepEqual(committed(), { test: ['npm', 'test', '--', '{test}'], stuckMinutes: 5 })
    const broken = await call('POST', '/settings/json', { base: readSettings(dir).base, json: '{not json' })
    assert.match(broken.text, /not valid JSON/)
  } finally {
    await close()
    cleanup()
  }
})

test('a failed commit puts the previous file back', { skip: process.platform === 'win32' }, () => {
  const { dir, head, cleanup } = repo({ test: ['npm', 'test', '--', '{test}'] })
  try {
    const before = head()
    const text = readFileSync(join(dir, 'factory.json'), 'utf8')
    mkdirSync(join(dir, '.git', 'hooks'), { recursive: true })
    writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "hook says no" >&2\nexit 1\n')
    chmodSync(join(dir, '.git', 'hooks', 'pre-commit'), 0o755)
    assert.throws(() => saveSettings(dir, '{"test":["npm","test","--","{test}"],"maxRuns":3}', { base: readSettings(dir).base }), /git commit failed: hook says no/)
    assert.equal(readFileSync(join(dir, 'factory.json'), 'utf8'), text)
    assert.equal(head(), before)
  } finally {
    cleanup()
  }
})

test('settingsFromForm builds a custom runner and drops blank settings', () => {
  const form = new URLSearchParams({ runner: 'command', 'runner.command': 'my-agent\n--prompt\n{promptFile}\n', 'runner.env': 'API_KEY, OTHER', env: '', ship: '' })
  const next = settingsFromForm(form, { env: ['OLD'], ship: { pr: 'draft' }, extra: 1 })
  assert.deepEqual(next, { extra: 1, runner: { command: ['my-agent', '--prompt', '{promptFile}'], env: ['API_KEY', 'OTHER'] } })
})

test('uncommitted factory.json edits are flagged, and the committed copy still wins', () => {
  const r = repo({ test: ['npm', 'test', '{test}'], maxRuns: 2 })
  try {
    assert.equal(uncommittedConfigNote(r.dir), undefined, 'a clean checkout has no note')
    assert.equal(withConfigNote(r.dir, 'board'), 'board')
    writeFileSync(join(r.dir, 'factory.json'), JSON.stringify({ test: ['npm', 'test', '{test}'], maxRuns: 5 }))
    assert.equal(readFactoryConfig(r.dir).maxRuns, 2, 'Factory still reads HEAD')
    assert.match(uncommittedConfigNote(r.dir), /Uncommitted changes in factory\.json are ignored/)
    assert.match(withConfigNote(r.dir, 'board'), /^board\n\nUncommitted changes in factory\.json/)
    r.run('commit', '-q', '-am', 'raise maxRuns')
    assert.equal(uncommittedConfigNote(r.dir), undefined)
    assert.equal(readFactoryConfig(r.dir).maxRuns, 5)
  } finally {
    r.cleanup()
  }
})

test('a new, never-committed factory.json is flagged too', () => {
  const r = repo()
  try {
    mkdirSync(join(r.dir, '.opencode'))
    writeFileSync(join(r.dir, '.opencode', 'factory.json'), '{}')
    assert.match(uncommittedConfigNote(r.dir), /\.opencode\/factory\.json/)
  } finally {
    r.cleanup()
  }
})
