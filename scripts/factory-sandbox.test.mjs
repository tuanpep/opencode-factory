import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { channelRequest } from '../dist/core/channel.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { readRuns, runPhase } from '../dist/core/runner.js'
import { bwrapArgs, decideSandbox, probeBwrap, sandboxReadOnlyPaths, userNamespaceSettings, wrapCommand } from '../dist/core/sandbox.js'
import { appendFactoryEvent } from '../dist/core/state.js'

// Pairs of (flag, source, destination) in a bwrap argv, so a test can ask what is bound and how.
function binds(args) {
  const out = []
  for (let i = 0; i < args.length; i++) {
    if (['--bind', '--ro-bind', '--bind-try', '--ro-bind-try'].includes(args[i])) out.push({ flag: args[i], from: args[i + 1], to: args[i + 2] })
  }
  return out
}
const tmpfs = (args) => args.flatMap((arg, i) => (arg === '--tmpfs' ? [args[i + 1]] : []))

const base = {
  worktree: '/work/repo-factory/e1.c1', gitCommonDir: '/work/repo/.git', home: '/home/me', channelDir: '/tmp/factory-ch-x',
  store: '/work/repo/.git/factory/runs/run-1.data', dataDir: '/home/me/.local/share/opencode', configDir: '/home/me/.config/opencode', cacheDir: '/home/me/.cache/opencode',
  holdout: '/srv/holdout/repo', approverDir: '/home/me/.config/opencode-factory/approver', readOnly: ['/home/me/.opencode/bin'], exists: () => true, isDirectory: () => true,
}

test('bwrapArgs: read-only root, private tmp, empty home, worktree writable, namespaces unshared', () => {
  const args = bwrapArgs(base)
  assert.deepEqual(args.slice(0, 2), ['--die-with-parent', '--new-session'])
  for (const flag of ['--unshare-pid', '--unshare-ipc', '--unshare-uts']) assert.ok(args.includes(flag), flag)
  assert.ok(!args.includes('--unshare-net'), 'network stays on (network "full")')
  assert.ok(!args.includes('--unshare-all'))
  const b = binds(args)
  assert.deepEqual(b[0], { flag: '--ro-bind', from: '/', to: '/' })
  assert.ok(args.join(' ').includes('--dev /dev --proc /proc --tmpfs /tmp'))
  for (const path of ['/home/me', '/home', '/root', '/mnt', '/media']) assert.ok(tmpfs(args).includes(path), `${path} is a tmpfs`)
  assert.ok(b.some((x) => x.flag === '--bind' && x.from === base.worktree && x.to === base.worktree), 'worktree is read-write')
  assert.ok(b.some((x) => x.flag === '--bind' && x.from === base.gitCommonDir), 'the common git dir is read-write')
  assert.ok(b.some((x) => x.flag === '--bind' && x.from === base.channelDir), 'the channel directory is read-write')
  assert.deepEqual(b.find((x) => x.from === base.store), { flag: '--bind', from: base.store, to: base.dataDir }, 'the per-run store covers the data dir')
  assert.ok(b.some((x) => x.flag === '--ro-bind-try' && x.from === base.configDir), 'config is read-only')
  assert.ok(b.some((x) => x.flag === '--ro-bind-try' && x.from === '/home/me/.opencode/bin'), 'the opencode binary directory is read-only')
  assert.ok(args.join(' ').includes('--overlay-src /home/me/.cache/opencode --tmp-overlay /home/me/.cache/opencode'), 'the cache is an overlay')
  assert.deepEqual(args.slice(-2), ['--chdir', base.worktree])
})

test('bwrapArgs: .git/factory is hidden; hooks, config, and info are read-only again after the git dir', () => {
  const args = bwrapArgs(base)
  const b = binds(args)
  const gitBind = args.indexOf(base.gitCommonDir)
  assert.ok(tmpfs(args).includes('/work/repo/.git/factory'))
  assert.ok(args.lastIndexOf('/work/repo/.git/factory') > gitBind, 'hidden after the git dir is bound')
  for (const name of ['hooks', 'config', 'info']) {
    const path = `/work/repo/.git/${name}`
    const index = b.findIndex((x) => x.flag === '--ro-bind-try' && x.from === path)
    assert.ok(index > b.findIndex((x) => x.from === base.gitCommonDir), `${path} read-only after the git dir`)
  }
  assert.ok(!b.some((x) => x.from === '/work/repo/.git/factory' || x.to === '/work/repo/.git/factory'), '.git/factory is never bound')
})

test('bwrapArgs: the holdout and the approver directory are never bound and are hidden', () => {
  const args = bwrapArgs(base)
  for (const secret of [base.holdout, base.approverDir]) {
    assert.ok(!binds(args).some((x) => x.from === secret || x.to === secret), `${secret} is not bound`)
    assert.ok(tmpfs(args).includes(secret), `${secret} is hidden`)
  }
  // The credentials a run needs come from the per-run store; the real store is not named at all.
  assert.ok(!args.some((arg) => arg.endsWith('/opencode.db')))
  const file = bwrapArgs({ ...base, holdout: '/srv/holdout.txt', isDirectory: () => false })
  assert.ok(file.join(' ').includes('--ro-bind /dev/null /srv/holdout.txt'))
  const absent = bwrapArgs({ ...base, exists: (path) => path !== base.holdout })
  assert.ok(!absent.includes(base.holdout), 'a holdout that does not exist is not named')
})

test('bwrapArgs: an empty config binds nothing it was not given', () => {
  const args = bwrapArgs({ worktree: '/w', gitCommonDir: '/w/.git', home: '/h', exists: () => false })
  assert.ok(!args.includes('--overlay-src'))
  assert.ok(!args.includes('/h/.local'))
  assert.deepEqual(binds(args).filter((x) => x.from !== '/').map((x) => x.from), ['/w', '/w/.git', '/w/.git/hooks', '/w/.git/config', '/w/.git/info'])
  assert.deepEqual(wrapCommand(['--x'], ['node', 'a']), ['bwrap', '--x', '--', 'node', 'a'])
})

test('sandboxReadOnlyPaths binds PATH entries under a hidden directory and nothing under /mnt', () => {
  const home = mkdtempSync(join(tmpdir(), 'factory-sbx-home-'))
  try {
    mkdirSync(join(home, 'tools', 'bin'), { recursive: true })
    const paths = sandboxReadOnlyPaths({ env: { PATH: [join(home, 'tools', 'bin'), '/usr/bin', '/mnt/c/Windows'].join(delimiter) }, home, hide: ['/mnt'], execPath: '/usr/bin/node', resolvConf: '/nonexistent' })
    assert.deepEqual(paths, [join(home, 'tools', 'bin')])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('factory.json sandbox: none by default, a string, or an object; bad values are named', () => {
  const parse = (value) => parseFactoryConfig(JSON.stringify(value === undefined ? {} : { sandbox: value }), { requireTest: false }).sandbox
  assert.deepEqual(parse(undefined), { mode: 'none', required: false, network: 'full', readOnly: [], readWrite: [] })
  assert.equal(parse('none').mode, 'none')
  assert.equal(parse('bwrap').mode, 'bwrap')
  assert.equal(parse('bwrap').required, false)
  assert.deepEqual(parse({ mode: 'bwrap', required: true, network: 'full', readOnly: ['/opt/tools'] }), { mode: 'bwrap', required: true, network: 'full', readOnly: ['/opt/tools'], readWrite: [] })
  assert.throws(() => parse('docker'), /sandbox must be "none", "bwrap"/)
  assert.throws(() => parse({ mode: 'bwrap', required: 'yes' }), /sandbox.required/)
  assert.throws(() => parse({ mode: 'bwrap', network: 'off' }), /sandbox.network must be "full"/)
  assert.throws(() => parse({ mode: 'bwrap', readOnly: ['relative'] }), /absolute paths/)
  assert.throws(() => parse(3), /sandbox must be/)
})

test('probeBwrap and decideSandbox: ready, missing, blocked, and unsupported', () => {
  const spawn = (script) => (command, args) => script(args)
  const ok = spawn((args) => (args[0] === '--version' ? { status: 0, stdout: 'bubblewrap 0.11.1\n', stderr: '' } : { status: 0, stdout: '', stderr: '' }))
  assert.deepEqual(probeBwrap({ platform: 'linux', spawn: ok }), { state: 'ready', version: '0.11.1' })
  const missing = probeBwrap({ platform: 'linux', spawn: spawn(() => ({ status: null, error: new Error('ENOENT'), stdout: '', stderr: '' })) })
  assert.equal(missing.state, 'missing')
  const blocked = probeBwrap({
    platform: 'linux', read: (path) => (path.endsWith('apparmor_restrict_unprivileged_userns') ? '1\n' : undefined),
    spawn: spawn((args) => (args[0] === '--version' ? { status: 0, stdout: 'bubblewrap 0.9.0', stderr: '' } : { status: 1, stdout: '', stderr: 'bwrap: No permissions to create new namespace\n' })),
  })
  assert.equal(blocked.state, 'blocked')
  assert.match(blocked.detail, /No permissions to create new namespace/)
  assert.match(blocked.kernel.join('\n'), /apparmor_restrict_unprivileged_userns = 1 \(blocks bwrap; sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0\)/)
  assert.equal(probeBwrap({ platform: 'win32' }).state, 'unsupported')
  assert.deepEqual(userNamespaceSettings(() => undefined), [])

  const none = { mode: 'none', required: false, network: 'full', readOnly: [], readWrite: [] }
  assert.deepEqual(decideSandbox(none, () => assert.fail('no probe for none')), { mode: 'none' })
  assert.deepEqual(decideSandbox({ ...none, mode: 'bwrap' }, () => ({ state: 'ready' })), { mode: 'bwrap' })
  const soft = decideSandbox({ ...none, mode: 'bwrap' }, () => missing)
  assert.equal(soft.mode, 'none')
  assert.match(soft.reason, /not installed/)
  assert.equal(soft.refuse, undefined)
  const hard = decideSandbox({ ...none, mode: 'bwrap', required: true }, () => blocked)
  assert.match(hard.refuse, /sandbox is required but bwrap cannot start here \(bwrap: No permissions/)
})

// --- runPhase -------------------------------------------------------------------------------------------------------

const FAKE_BD = `#!/usr/bin/env node
const fs = require('fs')
const file = process.env.FAKE_BD_DB
const db = JSON.parse(fs.readFileSync(file, 'utf8'))
const [cmd, ...rest] = process.argv.slice(2)
const args = rest.filter((arg) => !arg.startsWith('--'))
const flag = (name) => { const i = rest.indexOf(name); return i < 0 ? undefined : rest[i + 1] }
const save = () => fs.writeFileSync(file, JSON.stringify(db))
const out = (value) => fs.writeSync(1, JSON.stringify(value))
const get = (id) => { const issue = db.find((item) => item.id === id); if (!issue) { process.stderr.write('no issue'); process.exit(1) } return issue }
if (cmd === 'list') { const ids = (flag('--id') || '').split(','); out(db.filter((item) => ids.includes(item.id))) }
else if (cmd === 'show') out(get(args[0]))
else if (cmd === 'label') { const [op, id, label] = args; const issue = get(id); issue.labels = (issue.labels || []).filter((item) => item !== label); if (op === 'add') issue.labels.push(label); save(); out(issue) }
else if (cmd === 'close') { const issue = get(args[0]); issue.status = 'closed'; save(); out(issue) }
else process.exit(2)
`

function project(sandbox, runner = { command: [process.execPath, '-e', '0', '{promptFile}'] }) {
  const root = mkdtempSync(join(tmpdir(), 'factory-sandbox-'))
  const directory = join(root, 'repo')
  const bin = join(root, 'bin')
  mkdirSync(directory)
  mkdirSync(bin)
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(bin, 'bd'), FAKE_BD)
  chmodSync(join(bin, 'bd'), 0o755)
  writeFileSync(join(directory, 'factory.json'), JSON.stringify({ test: ['node', '--test', '{test}'], runner, sandbox, phaseTimeoutSeconds: 60 }))
  git('add', '.')
  git('commit', '-qm', 'base')
  const db = join(root, 'beads.json')
  writeFileSync(db, JSON.stringify([{ id: 'app-1', title: 'Issue', status: 'open', labels: ['factory:building'], description: 'x' }]))
  appendFactoryEvent(directory, { at: new Date().toISOString(), issue: 'app-1', session: 'ses_seed', agent: 'person', phase: 'planning', outcome: 'advance', to: 'building', status: 'moved' })
  const saved = { PATH: process.env.PATH, FAKE_BD_DB: process.env.FAKE_BD_DB }
  process.env.PATH = `${bin}${delimiter}${process.env.PATH}`
  process.env.FAKE_BD_DB = db
  const restore = () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  return { directory, restore }
}

const missing = () => ({ state: 'missing', detail: 'bwrap is not installed; install the bubblewrap package.' })
const ready = () => ({ state: 'ready', version: '0.11.1' })

test('runPhase: sandbox none records no sandbox field and never probes', async () => {
  const p = project('none')
  try {
    const run = await runPhase(p.directory, 'app-1', { overrides: { sandboxProbe: () => assert.fail('no probe'), spawn: async (_r, invocation) => { assert.equal(invocation.sandboxArgs, undefined); return { exit: 0, timedOut: false } } } })
    assert.equal(run.sandbox, undefined)
  } finally {
    p.restore()
  }
})

test('runPhase: bwrap that is not available falls back to none, says so in the log, and records why', async () => {
  const p = project('bwrap')
  try {
    const run = await runPhase(p.directory, 'app-1', { overrides: { sandboxProbe: missing, spawn: async (_r, invocation) => { assert.equal(invocation.sandboxArgs, undefined); return { exit: 0, timedOut: false } } } })
    assert.equal(run.sandbox, 'none')
    assert.match(run.sandboxNote, /not installed/)
    assert.match(readFileSync(run.log, 'utf8'), /sandbox "bwrap" was not used \(bwrap is not installed.*this run is not isolated/)
    assert.deepEqual(readRuns(p.directory).at(-1).sandbox, 'none')
  } finally {
    p.restore()
  }
})

test('runPhase: required refuses a run that cannot be sandboxed, before anything starts', async () => {
  const p = project({ mode: 'bwrap', required: true, network: 'full' })
  try {
    await assert.rejects(runPhase(p.directory, 'app-1', { overrides: { sandboxProbe: missing, spawn: async () => assert.fail('must not start') } }), /sandbox is required but bwrap is not installed.*Nothing started/)
    assert.equal(readRuns(p.directory).length, 0, 'a refused run leaves no record')
  } finally {
    p.restore()
  }
})

test('runPhase: a ready bwrap wraps the runner, seeds a store for opencode, and removes it after a reported outcome', async () => {
  const p = project('bwrap', { command: [process.execPath, '-e', '0', '{promptFile}'] })
  let seen
  try {
    const run = await runPhase(p.directory, 'app-1', {
      overrides: {
        sandboxProbe: ready,
        spawn: async (_r, invocation) => {
          seen = invocation
          const answer = await channelRequest('report', { issue: 'app-1', phase: 'building', outcome: 'review', reason: 'Done.' }, invocation.env)
          assert.match(answer, /app-1/)
          return { exit: 0, timedOut: false }
        },
      },
    })
    assert.equal(run.sandbox, 'bwrap')
    assert.equal(run.sandboxNote, undefined)
    assert.equal(run.result, 'moved')
    const args = seen.sandboxArgs
    assert.ok(args.includes('--unshare-pid') && !args.includes('--unshare-net'))
    const real = (path) => realpathSync(path)
    assert.ok(binds(args).some((x) => x.flag === '--bind' && x.from === real(seen.directory)), 'the worktree is bound')
    // A command runner has no OpenCode store to seed.
    assert.ok(!args.some((arg) => arg.endsWith('.data')))
    assert.ok(args.includes(`${real(p.directory)}/.git/factory`) || args.some((arg) => arg.endsWith('/.git/factory')), '.git/factory is hidden')
  } finally {
    p.restore()
  }
})

test('runPhase: for the opencode runner the store is seeded, bound over the data dir, kept on failure, removed on success', async () => {
  const p = project('bwrap', 'opencode')
  const seeded = []
  try {
    const overrides = (report) => ({
      sandboxProbe: ready,
      seedStore: (store, options) => { seeded.push(store); mkdirSync(store, { recursive: true }); writeFileSync(join(store, 'marker'), 'x'); assert.equal(options.program, 'opencode'); return undefined },
      spawn: async (_r, invocation) => {
        const bound = binds(invocation.sandboxArgs).find((x) => x.from.endsWith('.data'))
        assert.match(bound.to, /\/opencode$/, 'bound over the OpenCode data directory')
        if (report) await channelRequest('report', { issue: 'app-1', phase: 'building', outcome: 'review', reason: 'Done.' }, invocation.env)
        return { exit: report ? 0 : 1, timedOut: false }
      },
    })
    const failed = await runPhase(p.directory, 'app-1', { overrides: overrides(false) })
    assert.equal(failed.result, 'no-outcome')
    assert.ok(existsSync(join(seeded[0], 'marker')), 'the store of a failed run is kept')
    const ok = await runPhase(p.directory, 'app-1', { overrides: overrides(true) })
    assert.equal(ok.result, 'moved')
    assert.ok(!existsSync(seeded[1]), 'the store of a finished run is removed')
  } finally {
    p.restore()
  }
})

// --- real bwrap (opt-in) --------------------------------------------------------------------------------------------

const realProbe = process.env.FACTORY_TEST_SANDBOX === '1' ? probeBwrap() : undefined
const skipReal = process.env.FACTORY_TEST_SANDBOX !== '1' ? 'set FACTORY_TEST_SANDBOX=1 to run under a real bwrap' : realProbe.state === 'ready' ? false : `bwrap is ${realProbe.state}: ${realProbe.detail}`

test('real bwrap: the agent cannot read ~/.ssh or write outside the worktree, can write inside, and cannot see .git/factory', { skip: skipReal, timeout: 120000 }, () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'factory-sandbox-real-')))
  try {
    const home = join(root, 'home')
    const repo = join(root, 'repo')
    const linked = join(root, 'repo-linked')
    const holdout = join(root, 'holdout')
    const approver = join(root, 'approver')
    const channelDir = join(root, 'channel')
    for (const dir of [join(home, '.ssh'), repo, holdout, approver, channelDir]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(home, '.ssh', 'id_test'), 'SECRET-KEY')
    writeFileSync(join(holdout, 'secret.test.js'), 'HOLDOUT')
    writeFileSync(join(approver, 'token'), 'APPROVER')
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x.invalid' } })
    git(repo, 'init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'a.txt'), 'a')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'base')
    git(repo, 'worktree', 'add', '-q', '-b', 'child', linked)
    const common = join(repo, '.git')
    mkdirSync(join(common, 'factory'), { recursive: true })
    writeFileSync(join(common, 'factory', 'events.jsonl'), 'STATE')
    writeFileSync(join(root, 'outside.txt'), 'host')

    const args = bwrapArgs({
      worktree: linked, gitCommonDir: common, home, channelDir, tmp: '/tmp', holdout, approverDir: approver,
      readOnly: sandboxReadOnlyPaths({ env: process.env, home, packageRoot: undefined }),
    })
    const script = `
      const fs = require('fs'); const cp = require('child_process')
      const r = {}
      const attempt = (name, fn) => { try { r[name] = { ok: true, value: fn() } } catch (e) { r[name] = { ok: false, code: e.code || String(e.message).slice(0, 80) } } }
      attempt('ssh', () => fs.readFileSync(${JSON.stringify(join(home, '.ssh', 'id_test'))}, 'utf8'))
      attempt('sshList', () => fs.readdirSync(${JSON.stringify(join(home, '.ssh'))}))
      attempt('holdout', () => fs.readdirSync(${JSON.stringify(holdout)}))
      attempt('approver', () => fs.readdirSync(${JSON.stringify(approver)}))
      attempt('state', () => fs.readdirSync(${JSON.stringify(join(common, 'factory'))}))
      attempt('stateWrite', () => fs.writeFileSync(${JSON.stringify(join(common, 'factory', 'events.jsonl'))}, 'FORGED'))
      attempt('etc', () => fs.writeFileSync('/etc/factory-sandbox-test', 'x'))
      attempt('outside', () => fs.writeFileSync(${JSON.stringify(join(root, 'outside.txt'))}, 'changed'))
      attempt('sibling', () => fs.writeFileSync(${JSON.stringify(join(root, 'sibling.txt'))}, 'new'))
      attempt('inside', () => fs.writeFileSync(${JSON.stringify(join(linked, 'made.txt'))}, 'ok'))
      attempt('hook', () => fs.writeFileSync(${JSON.stringify(join(common, 'hooks', 'pre-commit'))}, 'x'))
      attempt('gitconfig', () => fs.appendFileSync(${JSON.stringify(join(common, 'config'))}, '[core]\\n\\thooksPath=/x\\n'))
      attempt('commit', () => { cp.execFileSync('git', ['add', 'made.txt'], { cwd: ${JSON.stringify(linked)} }); cp.execFileSync('git', ['commit', '-qm', 'inside'], { cwd: ${JSON.stringify(linked)}, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x.invalid' } }); return 'committed' })
      attempt('pids', () => fs.readdirSync('/proc').filter((n) => /^[0-9]+$/.test(n)).length)
      attempt('mnt', () => fs.readdirSync('/mnt'))
      process.stdout.write(JSON.stringify(r))
    `
    const result = spawnSync('bwrap', [...args, '--', process.execPath, '-e', script], { encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: home } })
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`)
    const r = JSON.parse(result.stdout)
    assert.equal(r.ssh.ok, false, 'cannot read ~/.ssh/id_test')
    assert.equal(r.sshList.ok, false)
    assert.deepEqual(r.holdout, { ok: true, value: [] }, 'the holdout directory is empty from inside')
    assert.deepEqual(r.approver, { ok: true, value: [] }, 'the approver directory is empty from inside')
    assert.deepEqual(r.state, { ok: true, value: [] }, '.git/factory is empty from inside')
    assert.equal(readFileSync(join(common, 'factory', 'events.jsonl'), 'utf8'), 'STATE', 'a write to .git/factory never reached the host')
    assert.equal(r.etc.ok, false, 'cannot write /etc')
    assert.equal(readFileSync(join(root, 'outside.txt'), 'utf8'), 'host', 'a write outside the worktree never reached the host')
    assert.ok(!existsSync(join(root, 'sibling.txt')))
    assert.equal(r.inside.ok, true)
    assert.equal(readFileSync(join(linked, 'made.txt'), 'utf8'), 'ok', 'a write inside the worktree reaches the host')
    assert.equal(r.hook.ok, false, 'cannot plant a hook')
    assert.ok(!existsSync(join(common, 'hooks', 'pre-commit')))
    assert.equal(r.gitconfig.ok, false, 'cannot edit .git/config')
    assert.deepEqual(r.commit, { ok: true, value: 'committed' }, 'git commit works in a linked worktree')
    assert.match(git(linked, 'log', '--format=%s', '-1').trim(), /inside/)
    assert.ok(r.pids.value < 20, `a private pid namespace (saw ${r.pids.value} processes)`)
    assert.ok(r.mnt.ok && !r.mnt.value.includes('c'), '/mnt/c (the Windows drive on WSL) is hidden; only the bound resolv.conf path may remain')
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
