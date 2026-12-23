import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { channelRequest, startRunChannel } from '../dist/core/channel.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { readRuns, runPhase } from '../dist/core/runner.js'
import { looseSiblings } from '../dist/core/refs.js'
import { bwrapArgs, decideSandbox, prepareRefPaths, probeBwrap, sandboxReadOnlyPaths, userNamespaceSettings, wrapCommand } from '../dist/core/sandbox.js'
import { appendFactoryEvent } from '../dist/core/state.js'

// bwrap, the container argv, and the limiter are Linux-only: the argv uses POSIX paths and the runPhase tests seed a Unix Beads stand-in.
const linuxOnly = process.platform === 'win32' ? 'Linux-only sandbox test' : false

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
  worktree: '/work/repo-factory/e1.c1', gitCommonDir: '/work/repo/.git', gitDir: '/work/repo/.git/worktrees/e1.c1', branch: 'refs/heads/factory/e1.c1', home: '/home/me', channelDir: '/tmp/factory-ch-x',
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
  assert.ok(b.some((x) => x.flag === '--ro-bind' && x.from === base.gitCommonDir), 'the common git dir is read-only')
  assert.ok(b.some((x) => x.flag === '--bind' && x.from === base.channelDir), 'the channel directory is read-write')
  assert.deepEqual(b.find((x) => x.from === base.store), { flag: '--bind', from: base.store, to: base.dataDir }, 'the per-run store covers the data dir')
  assert.ok(b.some((x) => x.flag === '--ro-bind-try' && x.from === base.configDir), 'config is read-only')
  assert.ok(b.some((x) => x.flag === '--ro-bind-try' && x.from === '/home/me/.opencode/bin'), 'the opencode binary directory is read-only')
  assert.ok(args.join(' ').includes('--overlay-src /home/me/.cache/opencode --tmp-overlay /home/me/.cache/opencode'), 'the cache is an overlay')
  assert.deepEqual(args.slice(-2), ['--chdir', base.worktree])
})

test('bwrapArgs: .git/factory is hidden; hooks, config, and info are read-only again after the git dir', { skip: linuxOnly }, () => {
  const args = bwrapArgs(base)
  const b = binds(args)
  const gitBind = args.indexOf(base.gitCommonDir)
  assert.ok(gitBind > 0)
  assert.ok(tmpfs(args).includes('/work/repo/.git/factory'))
  assert.ok(args.lastIndexOf('/work/repo/.git/factory') > gitBind, 'hidden after the git dir is bound')
  for (const name of ['hooks', 'config', 'info']) {
    const path = `/work/repo/.git/${name}`
    const index = b.findIndex((x) => x.flag === '--ro-bind-try' && x.from === path)
    assert.ok(index > b.findIndex((x) => x.from === base.gitCommonDir), `${path} read-only after the git dir`)
  }
  assert.ok(!b.some((x) => x.from === '/work/repo/.git/factory' || x.to === '/work/repo/.git/factory'), '.git/factory is never bound')
})

test('bwrapArgs: a linked worktree gets the common dir read-only, with objects, its own dir, and its own branch writable (of-gci.9)', { skip: linuxOnly }, () => {
  const common = base.gitCommonDir
  const own = `${common}/worktrees/e1.c1`
  const list = (path) => ({ [`${common}/refs/heads/factory`]: ['e1', 'e1.c1', 'e1.c2'], [`${common}/logs/refs/heads/factory`]: ['e1.c1', 'e1.c2'] })[path] ?? []
  const args = bwrapArgs({ ...base, gitDir: own, branch: 'refs/heads/factory/e1.c1', list })
  const b = binds(args)
  const writable = b.filter((x) => x.flag === '--bind').map((x) => x.from)
  assert.ok(b.some((x) => x.flag === '--ro-bind' && x.from === common), 'common dir read-only')
  for (const path of [`${common}/objects`, own, `${common}/refs/heads/factory`, `${common}/logs/refs/heads/factory`]) assert.ok(writable.includes(path), `${path} is writable`)
  for (const path of [common, `${common}/refs`, `${common}/refs/heads`, `${common}/packed-refs`, `${common}/worktrees`, `${common}/HEAD`, `${common}/refs/heads/factory/e1`]) assert.ok(!writable.includes(path), `${path} is not writable`)
  // Existing neighbours of the branch are read-only again on top of the writable directory.
  const after = (path) => b.findIndex((x) => x.flag === '--ro-bind' && x.from === path)
  assert.ok(after(`${common}/refs/heads/factory/e1`) > b.findIndex((x) => x.from === `${common}/refs/heads/factory`))
  assert.ok(after(`${common}/refs/heads/factory/e1.c2`) > 0 && after(`${common}/logs/refs/heads/factory/e1.c2`) > 0)
  assert.equal(after(`${common}/refs/heads/factory/e1.c1`), -1, 'the own ref stays writable')
  // A detached HEAD has no ref to write.
  const detached = bwrapArgs({ ...base, gitDir: own, branch: undefined })
  assert.ok(!binds(detached).some((x) => x.flag === '--bind' && x.from.includes('/refs/')))
})

test('bwrapArgs: the main checkout keeps its git dir writable but refs, logs, packed-refs, and worktrees read-only except its branch', { skip: linuxOnly }, () => {
  const common = base.gitCommonDir
  const args = bwrapArgs({ ...base, gitDir: common, branch: 'refs/heads/main', list: (path) => (path === `${common}/refs/heads` ? ['main', 'dev'] : []) })
  const b = binds(args)
  const index = (flag, path) => b.findIndex((x) => x.flag === flag && x.from === path)
  assert.ok(index('--bind', common) >= 0)
  for (const name of ['refs', 'logs', 'packed-refs', 'worktrees']) assert.ok(index('--ro-bind-try', `${common}/${name}`) > index('--bind', common), `${name} read-only after the git dir`)
  assert.ok(index('--bind', `${common}/refs/heads`) > index('--ro-bind-try', `${common}/refs`), 'the branch directory is writable again on top')
  assert.ok(index('--ro-bind', `${common}/refs/heads/dev`) > index('--bind', `${common}/refs/heads`), 'dev stays read-only')
  assert.equal(index('--ro-bind', `${common}/refs/heads/main`), -1)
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

test('bwrapArgs: an empty config binds nothing it was not given', { skip: linuxOnly }, () => {
  const args = bwrapArgs({ worktree: '/w', gitCommonDir: '/w/.git', home: '/h', exists: () => false })
  assert.ok(!args.includes('--overlay-src'))
  assert.ok(!args.includes('/h/.local'))
  assert.deepEqual(binds(args).filter((x) => x.from !== '/').map((x) => x.from), ['/w', '/w/.git', '/w/.git/refs', '/w/.git/logs', '/w/.git/packed-refs', '/w/.git/worktrees', '/w/.git/logs/HEAD', '/w/.git/hooks', '/w/.git/config', '/w/.git/info'])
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
  assert.deepEqual(parse(undefined), { mode: 'none', required: false, network: 'full', readOnly: [], readWrite: [], checks: true })
  assert.equal(parse('none').mode, 'none')
  assert.equal(parse('bwrap').mode, 'bwrap')
  assert.equal(parse('bwrap').required, false)
  assert.deepEqual(parse({ mode: 'bwrap', required: true, network: 'full', readOnly: ['/opt/tools'] }), { mode: 'bwrap', required: true, network: 'full', readOnly: ['/opt/tools'], readWrite: [], checks: true })
  assert.equal(parse({ mode: 'bwrap', checks: false }).checks, false)
  assert.throws(() => parse({ mode: 'bwrap', checks: 'no' }), /sandbox.checks/)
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

test('runPhase: sandbox none records no sandbox field and never probes', { skip: linuxOnly }, async () => {
  const p = project('none')
  try {
    const run = await runPhase(p.directory, 'app-1', { overrides: { sandboxProbe: () => assert.fail('no probe'), spawn: async (_r, invocation) => { assert.equal(invocation.sandboxArgs, undefined); return { exit: 0, timedOut: false } } } })
    assert.equal(run.sandbox, undefined)
  } finally {
    p.restore()
  }
})

test('runPhase: bwrap that is not available falls back to none, says so in the log, and records why', { skip: linuxOnly }, async () => {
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

test('runPhase: required refuses a run that cannot be sandboxed, before anything starts', { skip: linuxOnly }, async () => {
  const p = project({ mode: 'bwrap', required: true, network: 'full' })
  try {
    await assert.rejects(runPhase(p.directory, 'app-1', { overrides: { sandboxProbe: missing, spawn: async () => assert.fail('must not start') } }), /sandbox is required but bwrap is not installed.*Nothing started/)
    assert.equal(readRuns(p.directory).length, 0, 'a refused run leaves no record')
  } finally {
    p.restore()
  }
})

test('runPhase: a ready bwrap wraps the runner, seeds a store for opencode, and removes it after a reported outcome', { skip: linuxOnly }, async () => {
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

test('runPhase: for the opencode runner the store is seeded, bound over the data dir, kept on failure, removed on success', { skip: linuxOnly }, async () => {
  const p = project('bwrap', 'opencode')
  const seeded = []
  try {
    const overrides = (report) => ({
      sandboxProbe: ready,
      seedStore: (store, options) => {
        assert.equal(options.env.FACTORY_LINEAR_MCP_TOKEN, undefined)
        assert.equal(options.env.factory_linear_mcp_token, undefined)
        assert.equal(options.env.PATH, process.env.PATH)
        seeded.push(store)
        mkdirSync(store, { recursive: true })
        writeFileSync(join(store, 'marker'), 'x')
        assert.equal(options.program, 'opencode')
      },
      spawn: async (_r, invocation) => {
        const bound = binds(invocation.sandboxArgs).find((x) => x.from.endsWith('.data'))
        assert.match(bound.to, /\/opencode$/, 'bound over the OpenCode data directory')
        if (report) await channelRequest('report', { issue: 'app-1', phase: 'building', outcome: 'review', reason: 'Done.' }, invocation.env)
        return { exit: report ? 0 : 1, timedOut: false }
      },
    })
    const failed = await runPhase(p.directory, 'app-1', { overrides: overrides(false), env: { ...process.env, FACTORY_LINEAR_MCP_TOKEN: 'fixture', factory_linear_mcp_token: 'fixture' } })
    assert.equal(failed.result, 'no-outcome')
    assert.ok(existsSync(join(seeded[0], 'marker')), 'the store of a failed run is kept')
    const ok = await runPhase(p.directory, 'app-1', { overrides: overrides(true) })
    assert.equal(ok.result, 'moved')
    assert.ok(!existsSync(seeded[1]), 'the store of a finished run is removed')
  } finally {
    p.restore()
  }
})

// --- ref snapshot (of-gci.9) ----------------------------------------------------------------------------------------

test('runPhase: a run that moves another branch is tampered, the ref is restored, and its own branch may move', { skip: linuxOnly }, async () => {
  const p = project('none')
  try {
    const git = (...args) => execFileSync('git', args, { cwd: p.directory, encoding: 'utf8' }).trim()
    const base = git('rev-parse', 'HEAD')
    const main = git('branch', '--show-current')
    git('branch', 'factory/epic-1')
    git('pack-refs', '--all')
    git('commit', '-q', '--allow-empty', '-m', 'second')
    const second = git('rev-parse', 'HEAD')
    git('checkout', '-q', '-b', 'work')
    const run = await runPhase(p.directory, 'app-1', {
      overrides: {
        spawn: async () => {
          git('commit', '-q', '--allow-empty', '-m', 'own work')
          git('update-ref', `refs/heads/${main}`, base)
          git('update-ref', 'refs/heads/factory/epic-1', second)
          await channelRequest('report', { issue: 'app-1', phase: 'building', outcome: 'review', reason: 'Done.' }, process.env).catch(() => {})
          return { exit: 0, timedOut: false }
        },
      },
    })
    assert.equal(run.result, 'tampered')
    assert.match(run.error, new RegExp(`refs/heads/${main} \\(moved\\)`))
    assert.match(run.error, /refs\/heads\/factory\/epic-1 \(moved\)/)
    assert.equal(git('rev-parse', main), second, 'main is back where it was')
    assert.equal(git('rev-parse', 'factory/epic-1'), base, 'the epic branch is back where it was')
    assert.notEqual(git('rev-parse', 'work'), second, 'the own branch kept its commit')
    // Moving only the own branch is fine, and a deleted branch is put back.
    const ok = await runPhase(p.directory, 'app-1', { overrides: { spawn: async () => { git('commit', '-q', '--allow-empty', '-m', 'more'); return { exit: 0, timedOut: false } } } })
    assert.notEqual(ok.result, 'tampered')
    const gone = await runPhase(p.directory, 'app-1', { overrides: { spawn: async () => { git('branch', '-D', 'factory/epic-1'); return { exit: 0, timedOut: false } } } })
    assert.equal(gone.result, 'tampered')
    assert.equal(git('rev-parse', 'factory/epic-1'), base)
  } finally {
    p.restore()
  }
})

test('looseSiblings: packed-only branches next to the own branch get a loose file with the same value', () => {
  const p = project('none')
  try {
    const git = (...args) => execFileSync('git', args, { cwd: p.directory, encoding: 'utf8' }).trim()
    git('branch', 'factory/e1')
    git('branch', 'factory/e1.c1')
    git('pack-refs', '--all')
    const value = git('rev-parse', 'factory/e1')
    assert.deepEqual(looseSiblings(p.directory, 'refs/heads/factory/e1.c1'), ['refs/heads/factory/e1'])
    assert.equal(readFileSync(join(p.directory, '.git', 'refs', 'heads', 'factory', 'e1'), 'utf8').trim(), value)
    assert.equal(git('rev-parse', 'factory/e1'), value)
    assert.deepEqual(looseSiblings(p.directory, undefined), [])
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
    git(repo, 'branch', 'factory/epic')
    git(repo, 'worktree', 'add', '-q', '-b', 'factory/epic.c1', linked)
    git(repo, 'worktree', 'add', '-q', '-b', 'factory/epic.c2', join(root, 'repo-other'))
    git(repo, 'pack-refs', '--all')
    const common = join(repo, '.git')
    const branch = 'refs/heads/factory/epic.c1'
    prepareRefPaths(common, branch)
    looseSiblings(repo, branch)
    const mainSha = git(repo, 'rev-parse', 'main').trim()
    mkdirSync(join(common, 'factory'), { recursive: true })
    writeFileSync(join(common, 'factory', 'events.jsonl'), 'STATE')
    writeFileSync(join(root, 'outside.txt'), 'host')

    const args = bwrapArgs({
      worktree: linked, gitCommonDir: common, gitDir: join(common, 'worktrees', 'repo-linked'), branch, home, channelDir, tmp: '/tmp', holdout, approverDir: approver,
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
      attempt('moveMain', () => cp.execFileSync('git', ['update-ref', 'refs/heads/main', 'HEAD'], { cwd: ${JSON.stringify(linked)}, stdio: 'pipe' }))
      attempt('moveEpic', () => cp.execFileSync('git', ['update-ref', 'refs/heads/factory/epic', 'HEAD'], { cwd: ${JSON.stringify(linked)}, stdio: 'pipe' }))
      attempt('moveSibling', () => cp.execFileSync('git', ['update-ref', 'refs/heads/factory/epic.c2', 'HEAD'], { cwd: ${JSON.stringify(linked)}, stdio: 'pipe' }))
      attempt('newRef', () => cp.execFileSync('git', ['update-ref', 'refs/heads/main2', 'HEAD'], { cwd: ${JSON.stringify(linked)}, stdio: 'pipe' }))
      attempt('packRefs', () => cp.execFileSync('git', ['pack-refs', '--all'], { cwd: ${JSON.stringify(linked)}, stdio: 'pipe' }))
      attempt('packedWrite', () => fs.writeFileSync(${JSON.stringify(join(common, 'packed-refs'))}, ''))
      attempt('deleteOtherWorktree', () => fs.rmSync(${JSON.stringify(join(common, 'worktrees', 'repo-other'))}, { recursive: true }))
      attempt('otherWorktreeHead', () => fs.writeFileSync(${JSON.stringify(join(common, 'worktrees', 'repo-other', 'HEAD'))}, 'ref: refs/heads/main\\n'))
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
    assert.equal(git(repo, 'rev-parse', 'factory/epic.c1').trim(), git(linked, 'rev-parse', 'HEAD').trim(), 'the run branch moved')
    for (const name of ['moveMain', 'moveEpic', 'moveSibling', 'newRef', 'packRefs', 'packedWrite', 'deleteOtherWorktree', 'otherWorktreeHead']) assert.equal(r[name].ok, false, `${name} fails inside the sandbox`)
    assert.equal(git(repo, 'rev-parse', 'main').trim(), mainSha, 'main did not move')
    assert.equal(git(repo, 'rev-parse', 'factory/epic').trim(), mainSha, 'the epic branch did not move')
    assert.equal(git(repo, 'rev-parse', 'factory/epic.c2').trim(), mainSha, 'a sibling branch did not move')
    assert.ok(existsSync(join(common, 'worktrees', 'repo-other', 'HEAD')), 'another worktree kept its metadata')
    assert.ok(r.pids.value < 20, `a private pid namespace (saw ${r.pids.value} processes)`)
    assert.ok(r.mnt.ok && !r.mnt.value.includes('c'), '/mnt/c (the Windows drive on WSL) is hidden; only the bound resolv.conf path may remain')
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

// --- real bwrap: the state channel and the per-run store (opt-in) ---------------------------------------------------

/** Runs `script` (node source) under a real bwrap with the given bind options; returns the JSON it prints. */
async function runSandboxed(root, options, script, env = {}) {
  const home = join(root, 'home')
  mkdirSync(home, { recursive: true })
  const args = bwrapArgs({ tmp: '/tmp', home, readOnly: sandboxReadOnlyPaths({ env: process.env, home, packageRoot: undefined }), ...options })
  // Asynchronous: the channel server lives in this process and must keep answering while the sandboxed client runs.
  const result = await new Promise((resolve) => {
    const child = spawn('bwrap', [...args, '--', process.execPath, '-e', script], { env: { ...process.env, HOME: home, ...env } })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000)
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }) })
  })
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`)
  return JSON.parse(result.stdout)
}

// A POST to the channel socket, written without the factory modules so it runs from inside the sandbox.
const CLIENT = `
  const http = require('http')
  const post = (socketPath, token, endpoint, body) => new Promise((resolve) => {
    const payload = JSON.stringify(body)
    const req = http.request({ socketPath, path: '/v1/' + endpoint, method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', (e) => resolve({ error: e.code || String(e.message) }))
    req.end(payload)
  })
`

test('real bwrap: a sandboxed process reaches its own channel with its token, is refused with a wrong one, and cannot see another run\'s socket', { skip: skipReal, timeout: 120000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'factory-sandbox-chan-')))
  const repo = join(root, 'repo')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  const mine = await startRunChannel({ directory: repo, run: 'run-20261220000000-aaaaaa', issue: 'app-1', phase: 'building', role: 'factory-build' })
  const other = await startRunChannel({ directory: repo, run: 'run-20261220000000-bbbbbb', issue: 'app-2', phase: 'building', role: 'factory-build' })
  try {
    const dirOf = (channel) => channel.socketPath.slice(0, channel.socketPath.lastIndexOf('/'))
    assert.notEqual(dirOf(mine), dirOf(other), 'each run has its own channel directory')
    const event = { event: { type: 'session.execution.started' } }
    const r = await runSandboxed(root, { worktree: repo, gitCommonDir: join(repo, '.git'), channelDir: dirOf(mine) }, `
      ${CLIENT}
      const fs = require('fs')
      ;(async () => {
        const r = {}
        r.own = await post(${JSON.stringify(mine.socketPath)}, ${JSON.stringify(mine.token)}, 'activity', ${JSON.stringify(event)})
        r.wrong = await post(${JSON.stringify(mine.socketPath)}, 'not-the-token', 'activity', ${JSON.stringify(event)})
        r.otherToken = await post(${JSON.stringify(mine.socketPath)}, ${JSON.stringify(other.token)}, 'activity', ${JSON.stringify(event)})
        r.otherSocket = await post(${JSON.stringify(other.socketPath)}, ${JSON.stringify(other.token)}, 'activity', ${JSON.stringify(event)})
        r.otherExists = fs.existsSync(${JSON.stringify(other.socketPath)})
        r.otherDir = fs.existsSync(${JSON.stringify(dirOf(other))})
        r.tmp = fs.readdirSync('/tmp').sort()
        process.stdout.write(JSON.stringify(r))
      })()
    `)
    assert.equal(r.own.status, 200, JSON.stringify(r.own))
    assert.equal(JSON.parse(r.own.body).ok, true)
    assert.equal(r.wrong.status, 401, 'a wrong token is refused')
    assert.equal(r.otherToken.status, 401, 'another run\'s token does not open this run\'s channel')
    assert.equal(r.otherSocket.status, undefined)
    assert.equal(r.otherSocket.error, 'ENOENT', 'the other run\'s socket cannot be reached')
    assert.equal(r.otherExists, false)
    assert.equal(r.otherDir, false)
    assert.ok(r.tmp.includes(dirOf(mine).split('/').pop()) && !r.tmp.includes(dirOf(other).split('/').pop()), 'only this run\'s channel directory is in the private /tmp')
  } finally {
    await mine.close()
    await other.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('real bwrap: the per-run store is the only OpenCode data directory visible; the real one is not readable', { skip: skipReal, timeout: 120000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'factory-sandbox-store-')))
  try {
    const repo = join(root, 'repo')
    const store = join(root, 'store')
    mkdirSync(repo, { recursive: true })
    mkdirSync(store, { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
    writeFileSync(join(store, 'run-only.txt'), 'STORE')
    // The data directory a real run would shadow: the user's own, with a marker planted in a fake one beside it.
    const fakeHome = join(root, 'home')
    const realData = join(homedir(), '.local', 'share', 'opencode')
    const fakeData = join(fakeHome, '.local', 'share', 'opencode')
    mkdirSync(fakeData, { recursive: true })
    writeFileSync(join(fakeData, 'opencode.db'), 'HOST-CREDENTIALS')
    const script = (dir) => `
      const fs = require('fs')
      const r = {}
      const attempt = (name, fn) => { try { r[name] = { ok: true, value: fn() } } catch (e) { r[name] = { ok: false, code: e.code } } }
      attempt('data', () => fs.readdirSync(${JSON.stringify(dir)}).sort())
      attempt('db', () => fs.readFileSync(${JSON.stringify(join(dir, 'opencode.db'))}, 'utf8'))
      attempt('store', () => fs.readFileSync(${JSON.stringify(join(dir, 'run-only.txt'))}, 'utf8'))
      attempt('write', () => fs.writeFileSync(${JSON.stringify(join(dir, 'made.txt'))}, 'from-agent'))
      process.stdout.write(JSON.stringify(r))
    `
    const bound = await runSandboxed(root, { worktree: repo, gitCommonDir: join(repo, '.git'), store, dataDir: fakeData, home: fakeHome }, script(fakeData))
    assert.deepEqual(bound.data, { ok: true, value: ['run-only.txt'] }, 'only the store is listed at the data directory')
    assert.equal(bound.store.value, 'STORE', 'the per-run store is what appears at the data directory')
    assert.equal(bound.db.ok, false, 'the host database is shadowed')
    assert.equal(readFileSync(join(fakeData, 'opencode.db'), 'utf8'), 'HOST-CREDENTIALS')
    assert.equal(readFileSync(join(store, 'made.txt'), 'utf8'), 'from-agent', 'writes go to the per-run store')
    // The user's real data directory is hidden by the empty home (the sandbox is built with the real HOME here).
    const real = await runSandboxed(root, { worktree: repo, gitCommonDir: join(repo, '.git'), store, dataDir: realData, home: homedir() }, script(realData))
    assert.equal(real.store.value, 'STORE')
    assert.equal(real.db.ok, false, 'the real ~/.local/share/opencode database is not readable inside')
    assert.deepEqual(real.data.value.sort(), ['made.txt', 'run-only.txt'])
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
