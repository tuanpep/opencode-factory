import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sandboxedRun } from '../dist/core/check-sandbox.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { checkBwrapArgs, probeBwrap } from '../dist/core/sandbox.js'
import { runCommand } from '../dist/core/stations.js'

// bwrap, the container argv, and the limiter are Linux-only: the argv uses POSIX paths and the runPhase tests seed a Unix Beads stand-in.
const linuxOnly = process.platform === 'win32' ? 'Linux-only sandbox test' : false

const options = { worktree: '/work/repo-factory/e1.c1', gitCommonDir: '/work/repo/.git', home: '/home/me', holdout: '/srv/holdout/repo', approverDir: '/home/me/.config/opencode-factory/approver', readOnly: ['/home/me/.nvm/bin'], exists: () => true, isDirectory: () => true }
const tmpfs = (args) => args.flatMap((arg, i) => (arg === '--tmpfs' ? [args[i + 1]] : []))

test('checkBwrapArgs: worktree is a discarded overlay, git dir read-only, network unshared, hidden paths as the phase sandbox', { skip: linuxOnly }, () => {
  const args = checkBwrapArgs(options)
  assert.ok(args.includes('--unshare-net'))
  assert.ok(args.join(' ').includes(`--overlay-src ${options.worktree} --tmp-overlay ${options.worktree}`))
  assert.ok(!args.includes('--bind'), 'nothing is bound read-write')
  assert.ok(args.join(' ').includes(`--ro-bind ${options.gitCommonDir} ${options.gitCommonDir}`))
  for (const path of ['/home/me', '/home', '/mnt', options.gitCommonDir + '/factory', options.approverDir]) assert.ok(tmpfs(args).includes(path), `${path} hidden`)
  assert.ok(args.join(' ').includes('--ro-bind-try /home/me/.nvm/bin /home/me/.nvm/bin'))
  assert.deepEqual(args.slice(-2), ['--chdir', options.worktree])
})

test('checkBwrapArgs: the holdout is hidden for test and integrate, bound read-only for the holdout command only', () => {
  const plain = checkBwrapArgs(options)
  assert.ok(tmpfs(plain).includes(options.holdout))
  assert.ok(!plain.includes('--ro-bind') || !plain.join(' ').includes(`--ro-bind ${options.holdout} `))
  const holdout = checkBwrapArgs({ ...options, holdoutRun: true })
  assert.ok(holdout.join(' ').includes(`--ro-bind ${options.holdout} ${options.holdout}`))
  assert.ok(!tmpfs(holdout).includes(options.holdout))
  assert.ok(holdout.includes('--unshare-net'), 'the holdout has no network either')
  assert.ok(holdout.indexOf(options.holdout) > holdout.indexOf('/home/me'), 'bound after the home is hidden')
})

const config = (sandbox, extra = {}) => parseFactoryConfig(JSON.stringify({ test: ['npm', 'test', '{test}'], integrate: ['npm', 'run', 'check'], setup: ['npm', 'ci'], ...extra, ...(sandbox === undefined ? {} : { sandbox }) }), { requireTest: false })
const ok = { exit: 0, signal: null, timedOut: false, output: '' }
const ready = () => ({ state: 'ready', version: '0.11.0' })

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'factory-checks-')))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x.invalid' } })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(root, 'a.txt'), 'a')
  git('add', '.')
  git('commit', '-qm', 'base')
  return root
}

test('sandboxedRun: integrate and test run under bwrap, setup stays on the host, holdout gets its own bind', async () => {
  const root = repo()
  try {
    const holdout = join(root, '..', `holdout-${process.pid}`)
    mkdirSync(holdout)
    const cfg = config('bwrap', { holdout: { command: ['node', '{holdout}/x.js'], path: holdout } })
    const seen = []
    const run = sandboxedRun(async (command) => { seen.push(command); return ok }, cfg, { probe: ready })
    await run(['npm', 'run', 'check'], { cwd: root, env: { PATH: process.env.PATH }, timeoutSeconds: 5 })
    await run(['npm', 'ci'], { cwd: root, env: {}, timeoutSeconds: 5 })
    await run(['node', `${holdout}/x.js`], { cwd: root, env: { FACTORY_HOLDOUT: holdout }, timeoutSeconds: 5 })
    assert.equal(seen[0][0], 'bwrap')
    assert.deepEqual(seen[0].slice(-4), ['--', 'npm', 'run', 'check'])
    assert.ok(seen[0].includes('--unshare-net'))
    assert.deepEqual(seen[1], ['npm', 'ci'], 'setup is unchanged')
    assert.equal(seen[2][0], 'bwrap')
    assert.ok(seen[2].join(' ').includes(`--ro-bind ${holdout} ${holdout}`))
    assert.ok(!seen[0].join(' ').includes(`--ro-bind ${holdout} ${holdout}`))
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(join(root, '..', `holdout-${process.pid}`), { recursive: true, force: true })
  }
})

test('sandboxedRun: off when the mode is none or checks is false', async () => {
  const seen = []
  const base = async (command) => { seen.push(command); return ok }
  for (const sandbox of [undefined, 'none', { mode: 'bwrap', checks: false }]) {
    const run = sandboxedRun(base, config(sandbox), { probe: () => assert.fail('no probe') })
    await run(['npm', 'test'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  }
  assert.deepEqual(seen, [['npm', 'test'], ['npm', 'test'], ['npm', 'test']])
})

test('sandboxedRun: without a working bwrap it falls back with one warning, or refuses when required', async () => {
  const seen = []
  const warnings = []
  const missing = () => ({ state: 'missing', detail: 'bwrap is not installed.' })
  const run = sandboxedRun(async (command) => { seen.push(command); return ok }, config('bwrap'), { probe: missing, warn: (m) => warnings.push(m) })
  await run(['npm', 'test'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  await run(['npm', 'test'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  assert.equal(seen.length, 2)
  assert.deepEqual(seen[0], ['npm', 'test'])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /not used for checks/)
  const refuse = sandboxedRun(async () => assert.fail('must not run'), config({ mode: 'bwrap', required: true }), { probe: missing })
  const result = await refuse(['npm', 'test'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  assert.equal(result.exit, null)
  assert.match(result.error, /sandbox is required/)
})

// Real bwrap, opt in with FACTORY_TEST_SANDBOX=1.
const realProbe = process.env.FACTORY_TEST_SANDBOX === '1' ? probeBwrap() : undefined
const skipReal = process.env.FACTORY_TEST_SANDBOX !== '1' ? 'set FACTORY_TEST_SANDBOX=1 to run under a real bwrap' : realProbe.state === 'ready' ? false : `bwrap is ${realProbe.state}: ${realProbe.detail}`

test('real bwrap: a test command cannot change the checkout, reach the network, or read the holdout; the holdout command can read it', { skip: skipReal, timeout: 120000 }, async () => {
  const root = repo()
  const holdout = realpathSync(mkdtempSync(join(tmpdir(), 'factory-holdout-')))
  try {
    writeFileSync(join(holdout, 'h.txt'), 'HOLDOUT')
    mkdirSync(join(root, 'node_modules'))
    const cfg = config('bwrap', { holdout: { command: ['node', 'x'], path: holdout } })
    const script = `
      const fs = require('fs'); const net = require('net'); const r = {}
      const attempt = (name, fn) => { try { r[name] = { ok: true, value: fn() } } catch (e) { r[name] = { ok: false, code: e.code || String(e.message).slice(0, 60) } } }
      attempt('write', () => fs.writeFileSync('a.txt', 'CHANGED'))
      attempt('build', () => fs.writeFileSync('node_modules/out.js', 'x'))
      attempt('readBack', () => fs.readFileSync('node_modules/out.js', 'utf8'))
      attempt('holdout', () => fs.readFileSync(${JSON.stringify(join(holdout, 'h.txt'))}, 'utf8'))
      attempt('gitWrite', () => fs.writeFileSync(${JSON.stringify(join(root, '.git', 'hooks', 'pre-commit'))}, 'x'))
      attempt('home', () => fs.readdirSync(process.env.HOME).filter((n) => ['.ssh', '.gitconfig', '.config', '.aws', 'code'].includes(n)))
      const s = net.connect({ host: '1.1.1.1', port: 443 })
      s.on('error', (e) => { r.net = { ok: false, code: e.code }; done() })
      s.on('connect', () => { r.net = { ok: true }; done() })
      setTimeout(() => { r.net ??= { ok: false, code: 'timeout' }; done() }, 4000)
      function done() { console.log(JSON.stringify(r)); process.exit(0) }`
    const env = { PATH: process.env.PATH, HOME: process.env.HOME }
    const run = sandboxedRun(runCommand, cfg)
    const check = await run([process.execPath, '-e', script], { cwd: root, env, timeoutSeconds: 60 })
    assert.equal(check.exit, 0, check.output)
    const r = JSON.parse(check.output.trim().split('\n').at(-1))
    assert.equal(r.holdout.ok, false, 'the holdout is hidden from test and integrate')
    assert.equal(r.net.ok, false, 'no network')
    assert.equal(r.gitWrite.ok, false, 'hooks are read-only')
    assert.deepEqual(r.home.value, [], 'the real home is hidden; only bound tool directories show')
    assert.equal(r.readBack.value, 'x', 'build output is readable inside the run')
    assert.equal(execFileSync('cat', [join(root, 'a.txt')], { encoding: 'utf8' }), 'a', 'the host file is unchanged')
    assert.equal(execFileSync('ls', [join(root, 'node_modules')], { encoding: 'utf8' }), '', 'nothing was written to the host checkout')
    const held = await run([process.execPath, '-e', script], { cwd: root, env: { ...env, FACTORY_HOLDOUT: holdout }, timeoutSeconds: 60 })
    const h = JSON.parse(held.output.trim().split('\n').at(-1))
    assert.equal(h.holdout.value, 'HOLDOUT', 'the holdout command reads the holdout')
    assert.equal(h.net.ok, false)
    const bare = await sandboxedRun(runCommand, config(undefined))([process.execPath, '-e', script], { cwd: root, env, timeoutSeconds: 60 })
    assert.equal(JSON.parse(bare.output.trim().split('\n').at(-1)).holdout.ok, true, 'control: without the sandbox the holdout is readable')
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(holdout, { recursive: true, force: true })
  }
})
