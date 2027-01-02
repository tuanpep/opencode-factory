import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { containerArgs, containerCommand, containerEnvNames, decideContainer, probeContainer, wrapContainer } from '../dist/core/container.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { readRuns, runPhase } from '../dist/core/runner.js'
import { appendFactoryEvent } from '../dist/core/state.js'

// bwrap, the container argv, and the limiter are Linux-only: the argv uses POSIX paths and the runPhase tests seed a Unix Beads stand-in.
const linuxOnly = process.platform === 'win32' ? 'Linux-only sandbox test' : false

const IMAGE = 'registry.example/factory-run@sha256:0123456789abcdef'
const base = {
  engine: 'docker', image: IMAGE, worktree: '/work/repo-factory/e1.c1', gitCommonDir: '/work/repo/.git', gitDir: '/work/repo/.git/worktrees/e1.c1', branch: 'refs/heads/factory/e1.c1',
  channelDir: '/tmp/factory-ch-x', store: '/work/repo/.git/factory/runs/run-1.data', configDir: '/home/me/.config/opencode', holdout: '/srv/holdout/repo',
  approverDir: '/home/me/.config/opencode-factory/approver', readOnly: ['/opt/factory'], envNames: ['FACTORY_RUN', 'FACTORY_CHANNEL_TOKEN'], uid: 1000, gid: 1000,
  exists: () => true, list: (path) => (path.endsWith('refs/heads/factory') ? ['e1.c1', 'e1.c2', 'e1.c1.lock'] : []),
}
const mounts = (args) => args.flatMap((arg, i) => (arg === '-v' ? [args[i + 1]] : []))
const flagValue = (args, flag) => args[args.indexOf(flag) + 1]

test('containerArgs: read-only root, no capabilities, no privileges, private tmp, the image last', () => {
  const args = containerArgs(base)
  assert.deepEqual(args.slice(0, 4), ['run', '--rm', '--init', '-i'])
  for (const flag of ['--read-only', '--cap-drop']) assert.ok(args.includes(flag), flag)
  assert.equal(flagValue(args, '--cap-drop'), 'ALL')
  assert.equal(flagValue(args, '--security-opt'), 'no-new-privileges')
  assert.equal(flagValue(args, '--tmpfs'), '/tmp')
  assert.equal(flagValue(args, '--pids-limit'), '512')
  assert.equal(flagValue(args, '--user'), '1000:1000')
  assert.deepEqual(args.slice(-3), ['-w', base.worktree, IMAGE])
  assert.ok(!args.includes('--privileged'))
})

test('containerArgs: network default is bridge, "none" is none, and podman keeps the user id', () => {
  assert.equal(flagValue(containerArgs(base), '--network'), 'bridge')
  assert.equal(flagValue(containerArgs({ ...base, network: 'none' }), '--network'), 'none')
  assert.ok(!containerArgs(base).includes('--userns'), 'docker has no keep-id')
  const podman = containerArgs({ ...base, engine: 'podman' })
  assert.equal(flagValue(podman, '--userns'), 'keep-id')
})

test('containerArgs: the worktree is writable, the common git dir is read-only except objects, its own dir, and its own branch', { skip: linuxOnly }, () => {
  const m = mounts(containerArgs(base))
  assert.ok(m.includes(`${base.worktree}:${base.worktree}`))
  assert.ok(m.includes('/work/repo/.git:/work/repo/.git:ro'))
  assert.ok(m.includes('/work/repo/.git/objects:/work/repo/.git/objects'))
  assert.ok(m.includes('/work/repo/.git/worktrees/e1.c1:/work/repo/.git/worktrees/e1.c1'))
  assert.ok(m.includes('/work/repo/.git/refs/heads/factory:/work/repo/.git/refs/heads/factory'), 'the branch ref directory is writable')
  assert.ok(m.includes('/work/repo/.git/logs/refs/heads/factory:/work/repo/.git/logs/refs/heads/factory'), 'its reflog directory is writable')
  assert.ok(m.includes('/work/repo/.git/refs/heads/factory/e1.c2:/work/repo/.git/refs/heads/factory/e1.c2:ro'), 'a sibling branch is read-only again')
  assert.ok(!m.some((x) => x.includes('e1.c1.lock')) && !m.some((x) => x.includes('refs/heads/factory/e1.c1:')), 'the own ref and lock files stay writable')
  for (const name of ['hooks', 'config', 'info']) assert.ok(m.includes(`/work/repo/.git/${name}:/work/repo/.git/${name}:ro`), name)
  const args = containerArgs(base)
  assert.equal(args[args.indexOf('/work/repo/.git/factory') - 1], '--tmpfs', '.git/factory is hidden')
})

test('containerArgs: the main checkout keeps its git dir writable with refs, logs, packed-refs, and worktrees read-only', { skip: linuxOnly }, () => {
  const m = mounts(containerArgs({ ...base, worktree: '/work/repo', gitDir: '/work/repo/.git', branch: 'refs/heads/main' }))
  assert.ok(m.includes('/work/repo/.git:/work/repo/.git'))
  for (const name of ['refs', 'logs', 'packed-refs', 'worktrees']) assert.ok(m.includes(`/work/repo/.git/${name}:/work/repo/.git/${name}:ro`), name)
  assert.ok(m.includes('/work/repo/.git/logs/HEAD:/work/repo/.git/logs/HEAD'))
})

test('containerArgs: the store covers the data dir, config is read-only, the channel directory is writable', () => {
  const m = mounts(containerArgs(base))
  assert.ok(m.includes(`${base.store}:/factory/data/opencode`))
  assert.ok(m.includes('/home/me/.config/opencode:/factory/config/opencode:ro'))
  assert.ok(m.includes('/tmp/factory-ch-x:/tmp/factory-ch-x'))
  assert.ok(m.includes('/opt/factory:/opt/factory:ro'))
})

test('containerArgs: no holdout, approver, or home mount, even when an extra path would reach them', () => {
  const args = containerArgs({ ...base, readOnly: ['/srv', '/srv/holdout/repo/tests', '/home/me/.config/opencode-factory', '/opt/ok'], readWrite: ['/home/me/.config/opencode-factory/approver'] })
  const m = mounts(args)
  assert.ok(!m.some((x) => x.includes('/srv') || x.includes('opencode-factory')), 'nothing at or above a secret is mounted')
  assert.ok(m.includes('/opt/ok:/opt/ok:ro'))
  assert.ok(!m.some((x) => x.startsWith('/home/me:')), 'the home directory is not mounted')
  assert.ok(!args.some((x) => x.startsWith('HOME=/home')), 'HOME is not the host home')
})

test('containerArgs: environment variables pass by name, host-path variables never do, and no value appears', () => {
  const env = { PATH: '/home/me/bin', HOME: '/home/me', XDG_DATA_HOME: '/home/me/.local/share', FACTORY_CLI: 'x', FACTORY_RUN: 'run-1', FACTORY_CHANNEL_TOKEN: 'SECRET-TOKEN', OPENAI_API_KEY: 'SECRET-KEY' }
  const names = containerEnvNames(env)
  assert.deepEqual(names, ['FACTORY_CHANNEL_TOKEN', 'FACTORY_RUN', 'OPENAI_API_KEY'])
  const args = containerArgs({ ...base, envNames: names, fixedEnv: { FACTORY_CLI: 'node "/opt/factory/dist/cli/factory.js"' } })
  const e = args.flatMap((arg, i) => (arg === '-e' ? [args[i + 1]] : []))
  for (const name of names) assert.ok(e.includes(name), name)
  assert.ok(e.includes('HOME=/tmp/home') && e.includes('XDG_DATA_HOME=/factory/data'))
  assert.ok(!args.join(' ').includes('SECRET'))
  assert.ok(!e.some((x) => x.startsWith('PATH')))
})

test('containerCommand and wrapContainer: an absolute program becomes its name, the engine comes first', () => {
  assert.deepEqual(containerCommand(['/home/me/.bun/bin/opencode', 'run', '--x']), ['opencode', 'run', '--x'])
  assert.deepEqual(containerCommand(['node', '-e', '0']), ['node', '-e', '0'])
  assert.deepEqual(wrapContainer('podman', ['run', 'img'], ['/usr/bin/opencode', 'run']), ['podman', 'run', 'img', 'opencode', 'run'])
})

// --- config ---------------------------------------------------------------------------------------------------------
test('factory.json sandbox container: the image is required, the engine and network are checked', () => {
  const parse = (value) => parseFactoryConfig(JSON.stringify({ sandbox: value }), { requireTest: false }).sandbox
  assert.deepEqual(parse({ mode: 'container', image: IMAGE }), { mode: 'container', required: false, network: 'full', readOnly: [], readWrite: [], checks: true, image: IMAGE })
  assert.deepEqual(parse({ mode: 'container', image: IMAGE, engine: 'podman', network: 'none', required: true }), { mode: 'container', required: true, network: 'none', readOnly: [], readWrite: [], checks: true, engine: 'podman', image: IMAGE })
  assert.throws(() => parse('container'), /sandbox.image is required/)
  assert.throws(() => parse({ mode: 'container' }), /sandbox.image is required/)
  assert.throws(() => parse({ mode: 'container', image: '' }), /sandbox.image must not be empty/)
  assert.throws(() => parse({ mode: 'container', image: '--privileged' }), /image reference/)
  assert.throws(() => parse({ mode: 'container', image: IMAGE, engine: 'lxc' }), /sandbox.engine/)
  assert.throws(() => parse({ mode: 'container', image: IMAGE, network: 'off' }), /sandbox.network must be "full" or "none"/)
  assert.throws(() => parse({ mode: 'bwrap', network: 'none' }), /sandbox.network must be "full"/)
})

// --- probe and decision ---------------------------------------------------------------------------------------------
const answer = (table) => (command, args) => {
  const hit = table[`${command} ${args.join(' ')}`]
  if (hit === undefined) return { status: null, stdout: '', stderr: '', error: new Error('ENOENT') }
  return { status: hit.status ?? 0, stdout: hit.stdout ?? '', stderr: hit.stderr ?? '' }
}

test('probeContainer: prefers podman, falls back to docker, and reports a missing image or engine', () => {
  const both = { 'podman version': { stdout: 'Client:\nVersion: 5.0.1\n' }, [`podman image inspect ${IMAGE}`]: {}, 'docker version': { stdout: 'Version: 27.0\n' }, [`docker image inspect ${IMAGE}`]: {} }
  assert.equal(probeContainer({ image: IMAGE, spawn: answer(both) }).engine, 'podman')
  assert.equal(probeContainer({ image: IMAGE, engine: 'docker', spawn: answer(both) }).engine, 'docker')
  const dockerOnly = { 'docker version': { stdout: 'Version: 27.0\n' }, [`docker image inspect ${IMAGE}`]: {} }
  assert.deepEqual(probeContainer({ image: IMAGE, spawn: answer(dockerOnly) }), { state: 'ready', engine: 'docker', version: 'Version: 27.0' })
  const noImage = { 'docker version': { stdout: 'Version: 27.0\n' }, [`docker image inspect ${IMAGE}`]: { status: 1 } }
  const missingImage = probeContainer({ image: IMAGE, spawn: answer(noImage) })
  assert.equal(missingImage.state, 'no-image')
  assert.match(missingImage.detail, /no image/)
  const dead = probeContainer({ image: IMAGE, spawn: answer({ 'docker version': { status: 1, stderr: 'failed to connect to the docker API\n' } }) })
  assert.equal(dead.state, 'no-engine')
  assert.match(dead.detail, /podman is not installed; docker is installed but does not answer \(failed to connect/)
})

test('decideContainer: ready runs, otherwise falls back with a reason or refuses when required', () => {
  const config = (extra = {}) => ({ mode: 'container', required: false, network: 'full', readOnly: [], readWrite: [], image: IMAGE, ...extra })
  assert.deepEqual(decideContainer(config(), () => ({ state: 'ready', engine: 'podman' })), { mode: 'container', engine: 'podman' })
  const down = () => ({ state: 'no-engine', detail: 'No container engine is ready: docker is not installed.' })
  assert.match(decideContainer(config(), down).reason, /not installed/)
  assert.equal(decideContainer(config(), down).refuse, undefined)
  assert.match(decideContainer(config({ required: true }), down).refuse, /sandbox is required but No container engine/)
  assert.deepEqual(decideContainer({ ...config(), mode: 'bwrap' }, () => assert.fail('no probe')), { mode: 'none' })
})

// --- runPhase -------------------------------------------------------------------------------------------------------
const FAKE_BR = `#!/usr/bin/env node
const fs = require('fs')
const file = process.env.FAKE_BR_DB
const db = JSON.parse(fs.readFileSync(file, 'utf8'))
const [cmd, ...rest] = process.argv.slice(2)
const args = rest.filter((arg) => !arg.startsWith('--'))
const flag = (name) => { const i = rest.indexOf(name); return i < 0 ? undefined : rest[i + 1] }
const save = () => fs.writeFileSync(file, JSON.stringify(db))
const out = (value) => fs.writeSync(1, JSON.stringify(value))
const get = (id) => { const issue = db.find((item) => item.id === id); if (!issue) { process.stderr.write('no issue'); process.exit(1) } return issue }
if (cmd === 'list') { const ids = rest.filter((_, i) => rest[i - 1] === '--id'); out({ issues: db.filter((item) => ids.includes(item.id)) }) }
else if (cmd === 'show') out(get(args[0]))
else if (cmd === 'label') { const [op, id, label] = args; const issue = get(id); issue.labels = (issue.labels || []).filter((item) => item !== label); if (op === 'add') issue.labels.push(label); save(); out(issue) }
else if (cmd === 'close') { const issue = get(args[0]); issue.status = 'closed'; save(); out(issue) }
else process.exit(2)
`

function project(sandbox) {
  const root = mkdtempSync(join(tmpdir(), 'factory-container-'))
  const directory = join(root, 'repo')
  const bin = join(root, 'bin')
  mkdirSync(directory)
  mkdirSync(bin)
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(bin, 'br'), FAKE_BR)
  chmodSync(join(bin, 'br'), 0o755)
  writeFileSync(join(directory, 'factory.json'), JSON.stringify({ test: ['node', '--test', '{test}'], runner: { command: [process.execPath, '-e', '0', '{promptFile}'] }, sandbox, phaseTimeoutSeconds: 60 }))
  git('add', '.')
  git('commit', '-qm', 'base')
  const db = join(root, 'beads.json')
  writeFileSync(db, JSON.stringify([{ id: 'app-1', title: 'Issue', status: 'open', labels: ['factory:building'], description: 'x' }]))
  appendFactoryEvent(directory, { at: new Date().toISOString(), issue: 'app-1', session: 'ses_seed', agent: 'person', phase: 'planning', outcome: 'advance', to: 'building', status: 'moved' })
  const saved = { PATH: process.env.PATH, FAKE_BR_DB: process.env.FAKE_BR_DB }
  process.env.PATH = `${bin}${delimiter}${process.env.PATH}`
  process.env.FAKE_BR_DB = db
  const restore = () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  return { directory, restore }
}

const down = () => ({ state: 'no-engine', detail: 'No container engine is ready: docker is not installed.' })
const ready = () => ({ state: 'ready', engine: 'podman', version: '5.0.1' })
const spec = { mode: 'container', image: IMAGE }

test('runPhase: a ready container wraps the runner in the engine and records "container"', { skip: linuxOnly }, async () => {
  const p = project(spec)
  let seen
  try {
    const run = await runPhase(p.directory, 'app-1', {
      overrides: { containerProbe: ready, sandboxProbe: () => assert.fail('no bwrap probe'), spawn: async (_r, invocation) => { seen = invocation; return { exit: 0, timedOut: false } } },
    })
    assert.equal(run.sandbox, 'container')
    assert.equal(run.sandboxNote, undefined)
    assert.equal(seen.sandboxArgs, undefined)
    const argv = seen.wrap([process.execPath, '-e', '0'])
    assert.equal(argv[0], 'podman')
    assert.equal(argv[1], 'run')
    assert.ok(argv.includes(IMAGE) && argv.includes('keep-id'))
    assert.deepEqual(argv.slice(-3), ['node', '-e', '0'])
    assert.ok(mounts(argv).some((x) => x === `${realpathSync(seen.directory)}:${realpathSync(seen.directory)}`) || mounts(argv).some((x) => x.startsWith(`${seen.directory}:`)), 'the worktree is mounted')
    assert.ok(!argv.join(' ').includes(seen.env.FACTORY_CHANNEL_TOKEN ?? '\u0000'), 'the channel token is passed by name')
    assert.equal(readRuns(p.directory).at(-1).sandbox, 'container')
  } finally {
    p.restore()
  }
})

test('runPhase: a container that cannot start falls back to none, says so in the log, and records why', { skip: linuxOnly }, async () => {
  const p = project(spec)
  try {
    const run = await runPhase(p.directory, 'app-1', { overrides: { containerProbe: down, spawn: async (_r, invocation) => { assert.equal(invocation.wrap, undefined); return { exit: 0, timedOut: false } } } })
    assert.equal(run.sandbox, 'none')
    assert.match(run.sandboxNote, /not installed/)
    assert.match(readFileSync(run.log, 'utf8'), /sandbox "container" was not used \(No container engine.*this run is not isolated/)
  } finally {
    p.restore()
  }
})

test('runPhase: a required container that cannot start refuses the run before anything starts', { skip: linuxOnly }, async () => {
  const p = project({ ...spec, required: true })
  try {
    await assert.rejects(runPhase(p.directory, 'app-1', { overrides: { containerProbe: down, spawn: async () => assert.fail('must not start') } }), /sandbox is required but No container engine.*Nothing started/)
    assert.equal(readRuns(p.directory).length, 0)
  } finally {
    p.restore()
  }
})

// --- a real engine --------------------------------------------------------------------------------------------------
// Opt-in: FACTORY_TEST_CONTAINER=1 and a running Docker or Podman. FACTORY_TEST_CONTAINER_IMAGE names an image that has `sh`
// (default alpine:3). The image is never pulled by the test.
const image = process.env.FACTORY_TEST_CONTAINER_IMAGE || 'alpine:3'
const realProbe = process.env.FACTORY_TEST_CONTAINER === '1' ? probeContainer({ image }) : undefined
const skipReal = process.env.FACTORY_TEST_CONTAINER !== '1' ? 'set FACTORY_TEST_CONTAINER=1 to run under a real Docker or Podman' : realProbe.state === 'ready' ? false : `container engine: ${realProbe.state}: ${realProbe.detail}`

test('real container: the worktree is writable, the root, the git dir, and the home are not, and the holdout is absent', { skip: skipReal, timeout: 180000 }, () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'factory-container-real-')))
  try {
    const repo = join(root, 'repo')
    const linked = join(root, 'repo-linked')
    const holdout = join(root, 'holdout')
    for (const dir of [repo, holdout]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(holdout, 'secret.test.js'), 'HOLDOUT')
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x.invalid' } })
    git(repo, 'init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'a.txt'), 'a')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'base')
    git(repo, 'worktree', 'add', '-q', '-b', 'factory/x', linked)
    const common = join(repo, '.git')
    mkdirSync(join(common, 'factory'), { recursive: true })
    writeFileSync(join(common, 'factory', 'secret.json'), 'STATE')
    const script = [
      `echo ok > ${linked}/inside.txt || echo FAIL-inside`,
      'echo x > /etc/outside 2>/dev/null && echo FAIL-root',
      `echo x > ${common}/HEAD 2>/dev/null && echo FAIL-git`,
      `echo x > ${common}/refs/heads/main 2>/dev/null && echo FAIL-other-branch`,
      `test -e ${holdout}/secret.test.js && echo FAIL-holdout`,
      `test -e ${common}/factory/secret.json && echo FAIL-state`,
      'test "$(id -u)" = "' + (process.getuid?.() ?? 0) + '" || echo FAIL-uid',
      'echo done',
    ].join('\n')
    const engine = realProbe.engine
    const args = containerArgs({ engine, image, worktree: linked, gitCommonDir: common, gitDir: join(common, 'worktrees', 'linked'), branch: 'refs/heads/factory/x', holdout, network: 'none' })
    const result = spawnSync(engine, [...args, 'sh', '-c', script], { encoding: 'utf8', timeout: 120000 })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'done', result.stdout)
    assert.equal(readFileSync(join(linked, 'inside.txt'), 'utf8').trim(), 'ok')
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
