import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runDaemon, tick } from '../dist/core/daemon.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync } from 'node:fs'
import { delimiter } from 'node:path'
import { runAuto, startEpic } from '../dist/core/auto.js'
import { sandboxedRun } from '../dist/core/check-sandbox.js'
import { containerArgs } from '../dist/core/container.js'
import { containerLimitArgs, decideLimits, probeLimiter, systemdPrefix } from '../dist/core/limits.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { readRuns, runPhase, spawnRunner } from '../dist/core/runner.js'
import { runCommand } from '../dist/core/stations.js'
import { appendFactoryEvent } from '../dist/core/state.js'
import { collectCapacity } from '../dist/core/monitor.js'
import { DEFAULT_MAX_RUNS, describeRunSlots, maxRunsFrom, runSlotsAt, runSlotsDirFrom, slotUsage } from '../dist/core/slots.js'

// bwrap, the container argv, and the limiter are Linux-only: the argv uses POSIX paths and the runPhase tests seed a Unix Beads stand-in.
const linuxOnly = process.platform === 'win32' ? 'Linux-only sandbox test' : false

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

test('slotUsage counts live holders against the limit and lists a stale holder apart', () => {
  const dir = tempDir()
  try {
    const slots = runSlotsAt(dir, 3)
    const free = slots.tryAcquire('app-1 building')
    assert.ok(free)
    writeFileSync(join(dir, '2.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, owner: 'crashed 1', at: '2026-12-19T00:00:00.000Z' }))
    const usage = slotUsage(slots)
    assert.equal(usage.limit, 3)
    assert.equal(usage.used, 1)
    assert.deepEqual(usage.holders.map((holder) => holder.owner), ['app-1 building'])
    assert.deepEqual(usage.stale.map((holder) => [holder.slot, holder.owner]), [[2, 'crashed 1']])
    free()
    assert.equal(slotUsage(slots).used, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('collectCapacity reports slots with the run holding each, epics, and the daemon', () => {
  const slotsDir = tempDir()
  const repo = tempDir()
  try {
    execFileSync('git', ['init', '-q', repo])
    const state = join(repo, '.git', 'factory')
    mkdirSync(join(state, 'runs'), { recursive: true })
    mkdirSync(join(state, 'auto'), { recursive: true })
    const run = { id: 'run-20261219000000-abcdef', issue: 'app-1', phase: 'building', startedAt: '2026-12-19T10:00:00.000Z', log: join(state, 'runs', 'x.log'), workdir: repo, pid: process.pid }
    writeFileSync(join(state, 'runs', 'app-1.active.json'), JSON.stringify(run))
    // Two epics: one with no process running it (stopped), one finished.
    const child = { issue: 'app-1', title: 'T', worktree: repo, branch: 'b', base: 'abc', slot: 1, claims: [], exclusive: false, mergeAttempts: 0, startedAt: '2026-12-19T09:00:00.000Z' }
    const epic = (id, status) => ({ epic: id, title: id, branch: `factory/${id}`, base: 'abc', baseRef: 'main', approvedBy: 'p', approvedAt: '2026-12-19T09:00:00.000Z', status, integration: 'i', planned: ['app-1'], children: { 'app-1': child } })
    writeFileSync(join(state, 'auto', 'ep-1.json'), JSON.stringify(epic('ep-1', 'running')))
    writeFileSync(join(state, 'auto', 'ep-2.json'), JSON.stringify(epic('ep-2', 'finished')))
    const env = { ...process.env, FACTORY_SLOTS_DIR: slotsDir, FACTORY_MAX_RUNS: '3' }
    const slots = runSlotsAt(slotsDir, 3)
    const release = slots.tryAcquire('ep-1/app-1 building')
    assert.ok(release)
    writeFileSync(join(slotsDir, '2.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, owner: 'crashed 1', at: '' }))

    const capacity = collectCapacity(repo, { env })
    assert.equal(capacity.slots.limit, 3)
    assert.equal(capacity.slots.used, 1)
    assert.equal(capacity.slots.holders.length, 1)
    assert.deepEqual([capacity.slots.holders[0].epic, capacity.slots.holders[0].issue, capacity.slots.holders[0].run], ['ep-1', 'app-1', run.id])
    assert.deepEqual(capacity.slots.stale.map((holder) => holder.owner), ['crashed 1'])
    assert.deepEqual(capacity.epics, { running: 0, stopped: 1, total: 2 })
    assert.deepEqual(capacity.daemon, { alive: false, pid: undefined })

    writeFileSync(join(state, 'daemon.pid'), `${process.pid}\n`)
    assert.deepEqual(collectCapacity(repo, { env }).daemon, { alive: true, pid: process.pid })
    writeFileSync(join(state, 'daemon.pid'), `${2 ** 22 + 12345}\n`)
    assert.deepEqual(collectCapacity(repo, { env }).daemon, { alive: false, pid: undefined })
    release()
  } finally {
    rmSync(slotsDir, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  }
})

test('a running daemon keeps a pid file that its exit removes, and a --once pass leaves none', async () => {
  const repo = tempDir()
  try {
    execFileSync('git', ['init', '-q', repo])
    const pidFile = join(repo, '.git', 'factory', 'daemon.pid')
    const overrides = {
      config: parseFactoryConfig('{"runner": {"command": ["x", "{prompt}"]}}', { requireTest: false }),
      collectBoard: async () => ({ columns: { intake: [], triage: [], planning: [], building: [], review: [], done: [], canceled: [] }, approvals: [], problems: [], runs: [] }),
    }
    mkdirSync(join(repo, '.git', 'factory'), { recursive: true })
    await runDaemon(repo, { once: true, log: () => {}, overrides })
    assert.equal(existsSync(pidFile), false)
    const controller = new AbortController()
    const daemon = runDaemon(repo, { intervalSeconds: 60, signal: controller.signal, log: () => {}, overrides })
    for (let n = 0; n < 50 && !existsSync(pidFile); n++) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(readFileSync(pidFile, 'utf8').trim(), String(process.pid))
    controller.abort()
    await daemon
    assert.equal(existsSync(pidFile), false)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

// --- integrate and holdout take a run slot ---------------------------------------------------------------------

function memoryBeads(issues) {
  const db = new Map(issues.map((issue) => [issue.id, { status: 'open', labels: [], deps: [], ...issue }]))
  const get = (id) => {
    const issue = db.get(id)
    if (!issue) throw new Error(`no ${id}`)
    return issue
  }
  const children = (epic) => [...db.values()].filter((issue) => issue.parent === epic)
  return {
    db,
    show: (_dir, id) => structuredClone(get(id)),
    isReady: () => true,
    claim: () => {},
    claimAs: (_dir, id, actor) => Object.assign(get(id), { assignee: actor, status: 'in_progress' }),
    addLabel: (_dir, id, label) => {
      const issue = get(id)
      if (!issue.labels.includes(label)) issue.labels.push(label)
    },
    removeLabel: (_dir, id, label) => {
      get(id).labels = get(id).labels.filter((item) => item !== label)
    },
    close: (_dir, id) => {
      get(id).status = 'closed'
    },
    reopen: (_dir, id) => {
      get(id).status = 'open'
    },
    create: () => assert.fail('no create'),
    children: (_dir, epic) => children(epic).map((issue) => structuredClone(issue)),
    ready: (_dir, epic) => children(epic).filter((issue) => issue.status === 'open' && !issue.assignee).map((issue) => structuredClone(issue)),
    swarm: (_dir, epic) => ({ epic_id: epic, swarmable: true, errors: null, warnings: null, total_issues: children(epic).length, closed_issues: 0, max_parallelism: 1, ready_fronts: [] }),
  }
}

function gitProject() {
  const root = mkdtempSync(join(tmpdir(), 'factory-slots-auto-'))
  const directory = join(root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', directory])
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim()
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(directory, 'check.js'), 'process.exit(0)\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return { root, directory, git }
}

test('integrate takes a run slot: with every slot busy the merge waits for the next pass, then proceeds', { timeout: 60000 }, async () => {
  const { root, directory, git } = gitProject()
  const slotDir = tempDir()
  const stop = new AbortController()
  try {
    const slots = runSlotsAt(slotDir, 2)
    const config = parseFactoryConfig(JSON.stringify({ runner: { command: ['agent', '{prompt}'] }, integrate: ['node', 'check.js'], autoConcurrency: 1, maxRuns: 2 }), { requireTest: false })
    const beads = memoryBeads([{ id: 'ep', title: 'Epic', issue_type: 'epic' }, { id: 'ep.1', parent: 'ep', issue_type: 'task', title: 'A', description: 'Files: a.txt' }])
    // The first slot is held by another process. The agent runs in the second and, on leaving, hands that slot to another
    // holder, so the pool is full when the merge starts.
    const outside = slots.tryAcquire('outside 1')
    let steal = false
    const runPhase = async (dir, issue, { workdir }) => {
      const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
      const actor = { session: `run-${issue}`, agent: phase === 'review' ? 'review' : 'factory' }
      if (phase === 'building') {
        writeFileSync(join(workdir, 'a.txt'), 'a\n')
        await moveIssue(dir, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor })
      } else {
        const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'Looks right.' })
        await moveIssue(dir, report, { beads, actor, extra })
        const mine = slots.holders().find((holder) => holder.owner === 'ep/ep.1 review')
        writeFileSync(join(slotDir, `${mine.slot}.lock`), JSON.stringify({ pid: process.pid, owner: 'outside 2', at: '' }))
        steal = true
      }
      return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
    }
    const integrateHolders = []
    const check = async (command, options) => {
      if (command[0] === 'node') integrateHolders.push(slots.holders().map((holder) => holder.owner))
      return runCommand(command, options)
    }
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const lines = []
    const run = runAuto(directory, 'ep', { beads, config, runPhase, runCommand: check, slots, intervalSeconds: 0.05, signal: stop.signal, log: (line) => lines.push(line) })
    for (let n = 0; n < 100 && !steal; n++) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.ok(steal, lines.join('\n'))
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.equal(integrateHolders.length, 0, 'the integrate check does not run while the pool is full')
    assert.equal(git('rev-parse', 'refs/heads/factory/ep'), git('rev-parse', 'main'), 'nothing merged')
    assert.ok(lines.some((line) => /ep\.1 waits for a run slot/.test(line)), lines.join('\n'))
    outside()
    rmSync(join(slotDir, '2.lock'), { force: true }) // the other holder leaves
    const summary = await run
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.equal(integrateHolders.length >= 1, true, 'the check ran once a slot was free')
    assert.ok(integrateHolders[0].includes('ep/ep.1 integrate'), `the check ran holding a slot: ${integrateHolders[0]}`)
    assert.equal(slots.holders().length, 0, 'the merge freed its slot')
    assert.match(git('ls-tree', '--name-only', 'refs/heads/factory/ep'), /a\.txt/)
  } finally {
    stop.abort()
    rmSync(root, { recursive: true, force: true })
    rmSync(slotDir, { recursive: true, force: true })
  }
})

// --- limits ---------------------------------------------------------------------------------------------------------

const parseLimits = (value) => parseFactoryConfig(JSON.stringify(value === undefined ? {} : { limits: value }), { requireTest: false }).limits

test('factory.json limits: absent means none, numbers are positive, and bad values are named', () => {
  assert.deepEqual(parseLimits(), { required: false })
  assert.deepEqual(parseLimits({ memoryMB: 2048, cpus: 1.5, pids: 256, required: true }), { memoryMB: 2048, cpus: 1.5, pids: 256, required: true })
  assert.deepEqual(parseLimits({ pids: 64 }), { pids: 64, required: false })
  for (const bad of [{ memoryMB: 0 }, { cpus: -1 }, { pids: 1.5 }, { memoryMB: '4g' }, { required: 'yes' }, 'big']) assert.throws(() => parseLimits(bad), /limits/, JSON.stringify(bad))
})

test('container limits: the engine gets --memory, --cpus, and --pids-limit, and the 512 default stays without one', () => {
  const base = { engine: 'docker', image: 'img@sha256:1', worktree: '/w', gitCommonDir: '/g', exists: () => false, list: () => [], uid: 1, gid: 1 }
  const flag = (args, name) => args[args.indexOf(name) + 1]
  const none = containerArgs(base)
  assert.equal(flag(none, '--pids-limit'), '512')
  assert.ok(!none.includes('--memory') && !none.includes('--cpus'))
  const limited = containerArgs({ ...base, memoryMB: 1024, cpus: 1.5, pidsLimit: 128 })
  assert.equal(flag(limited, '--memory'), '1024m')
  assert.equal(flag(limited, '--cpus'), '1.5')
  assert.equal(flag(limited, '--pids-limit'), '128')
  assert.deepEqual(containerLimitArgs({ memoryMB: 512, cpus: 2, required: false }), ['--memory', '512m', '--cpus', '2'])
})

test('systemd-run wrapper: memory, CPU quota, and tasks become scope properties', () => {
  assert.deepEqual(systemdPrefix({ memoryMB: 1024, cpus: 1.5, pids: 100, required: false }), [
    'systemd-run', '--user', '--scope', '--quiet', '-p', 'MemoryMax=1024M', '-p', 'MemorySwapMax=0', '-p', 'CPUQuota=150%', '-p', 'TasksMax=100', '--',
  ])
  assert.deepEqual(systemdPrefix({ pids: 10, required: false }), ['systemd-run', '--user', '--scope', '--quiet', '-p', 'TasksMax=10', '--'])
})

test('decideLimits: systemd-run first, prlimit for memory only, otherwise a warning, or a refusal when required', () => {
  const full = { memoryMB: 100, cpus: 1, pids: 10, required: false }
  assert.deepEqual(decideLimits({ required: false }, () => assert.fail('no probe without limits')), { limiter: 'none' })
  assert.equal(decideLimits(full, () => ({ limiter: 'systemd-run' })).limiter, 'systemd-run')
  const prlimit = decideLimits(full, () => ({ limiter: 'prlimit', detail: 'no user systemd' }))
  assert.deepEqual(prlimit.prefix, ['prlimit', `--as=${100 * 1024 * 1024}`, '--'])
  assert.match(prlimit.warning, /cpus and pids not limited/)
  assert.match(decideLimits({ ...full, required: true }, () => ({ limiter: 'prlimit', detail: 'x' })).refuse, /prlimit cannot limit cpus and pids/)
  assert.equal(decideLimits({ memoryMB: 100, required: true }, () => ({ limiter: 'prlimit', detail: 'x' })).limiter, 'prlimit')
  const none = decideLimits(full, () => ({ limiter: 'none', detail: 'prlimit is not available.' }))
  assert.equal(none.prefix, undefined)
  assert.match(none.warning, /not limited/)
  assert.match(decideLimits({ ...full, required: true }, () => ({ limiter: 'none', detail: 'nothing.' })).refuse, /limits are required but nothing/)
})

test('probeLimiter: systemd-run --user when it works, else prlimit, else none', () => {
  const answer = (table) => (command, args) => table[command] ?? { error: new Error('ENOENT'), status: null, stdout: '', stderr: '' }
  const ok = { status: 0, stdout: '', stderr: '' }
  assert.equal(probeLimiter({ platform: 'linux', spawn: answer({ 'systemd-run': ok, prlimit: ok }) }).limiter, 'systemd-run')
  const noUser = { status: 1, stdout: '', stderr: 'Failed to connect to bus' }
  const second = probeLimiter({ platform: 'linux', spawn: answer({ 'systemd-run': noUser, prlimit: ok }) })
  assert.equal(second.limiter, 'prlimit')
  assert.match(second.detail, /Failed to connect to bus/)
  assert.equal(probeLimiter({ platform: 'linux', spawn: answer({}) }).limiter, 'none')
  assert.equal(probeLimiter({ platform: 'darwin' }).limiter, 'none')
})

test('check commands run under the limit wrapper, and setup does not', async () => {
  const config = parseFactoryConfig(JSON.stringify({ setup: ['npm', 'ci'], limits: { memoryMB: 256 } }), { requireTest: false })
  const seen = []
  const run = sandboxedRun(async (command) => { seen.push(command); return { exit: 0, signal: null, timedOut: false, output: '' } }, config, { limiterProbe: () => ({ limiter: 'systemd-run' }) })
  await run(['npm', 'ci'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  await run(['npm', 'test'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  assert.deepEqual(seen[0], ['npm', 'ci'])
  assert.deepEqual(seen[1].slice(0, 4), ['systemd-run', '--user', '--scope', '--quiet'])
  assert.deepEqual(seen[1].slice(-2), ['npm', 'test'])
  const warnings = []
  const required = parseFactoryConfig(JSON.stringify({ limits: { cpus: 1, required: true } }), { requireTest: false })
  const refused = await sandboxedRun(async () => assert.fail('must not run'), required, { limiterProbe: () => ({ limiter: 'none', detail: 'nothing.' }), warn: (line) => warnings.push(line) })(['x'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  assert.match(refused.error, /limits are required/)
  const soft = parseFactoryConfig(JSON.stringify({ limits: { cpus: 1 } }), { requireTest: false })
  const unlimited = []
  const lax = sandboxedRun(async (command) => { unlimited.push(command); return { exit: 0, signal: null, timedOut: false, output: '' } }, soft, { limiterProbe: () => ({ limiter: 'none', detail: 'nothing.' }), warn: (line) => warnings.push(line) })
  await lax(['x'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  await lax(['x'], { cwd: '/x', env: {}, timeoutSeconds: 1 })
  assert.deepEqual(unlimited, [['x'], ['x']])
  assert.equal(warnings.length, 1, 'one warning')
})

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

function phaseProject(extra) {
  const root = mkdtempSync(join(tmpdir(), 'factory-limits-run-'))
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
  writeFileSync(join(directory, 'factory.json'), JSON.stringify({ test: ['node', '--test', '{test}'], runner: { command: [process.execPath, '-e', '0', '{promptFile}'] }, phaseTimeoutSeconds: 60, maxRuns: 64, ...extra }))
  git('add', '.')
  git('commit', '-qm', 'base')
  const db = join(root, 'beads.json')
  writeFileSync(db, JSON.stringify([{ id: 'app-1', title: 'Issue', status: 'open', labels: ['factory:building'], description: 'x' }]))
  appendFactoryEvent(directory, { at: new Date().toISOString(), issue: 'app-1', session: 'ses_seed', agent: 'person', phase: 'planning', outcome: 'advance', to: 'building', status: 'moved' })
  const saved = { PATH: process.env.PATH, FAKE_BR_DB: process.env.FAKE_BR_DB, FACTORY_SLOTS_DIR: process.env.FACTORY_SLOTS_DIR }
  process.env.PATH = `${bin}${delimiter}${process.env.PATH}`
  process.env.FAKE_BR_DB = db
  process.env.FACTORY_SLOTS_DIR = join(root, 'slots')
  return { directory, restore: () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  } }
}

test('runPhase: limits wrap a bare or bwrap run with the limiter, and a required limit that cannot hold refuses', { skip: linuxOnly }, async () => {
  const p = phaseProject({ limits: { memoryMB: 512, pids: 64 } })
  try {
    let seen
    const run = await runPhase(p.directory, 'app-1', { overrides: { limiterProbe: () => ({ limiter: 'systemd-run' }), spawn: async (_r, invocation) => { seen = invocation; return { exit: 0, timedOut: false } } } })
    assert.equal(run.result, 'no-outcome')
    assert.deepEqual(seen.limitPrefix.slice(0, 4), ['systemd-run', '--user', '--scope', '--quiet'])
    assert.ok(seen.limitPrefix.includes('MemoryMax=512M') && seen.limitPrefix.includes('TasksMax=64'))
    const second = await runPhase(p.directory, 'app-1', { overrides: { limiterProbe: () => ({ limiter: 'none', detail: 'nothing.' }), spawn: async (_r, invocation) => { assert.equal(invocation.limitPrefix, undefined); return { exit: 0, timedOut: false } } } })
    assert.match(readFileSync(second.log, 'utf8'), /limits were not applied \(nothing\); this run is not limited/)
  } finally {
    p.restore()
  }
  const strict = phaseProject({ limits: { memoryMB: 512, required: true } })
  try {
    await assert.rejects(runPhase(strict.directory, 'app-1', { overrides: { limiterProbe: () => ({ limiter: 'none', detail: 'nothing.' }), spawn: async () => assert.fail('must not start') } }), /limits are required but nothing.*Nothing started/)
    assert.equal(readRuns(strict.directory).length, 0)
  } finally {
    strict.restore()
  }
})

test('runPhase: container mode passes the limits to the engine and does not use the limiter', { skip: linuxOnly }, async () => {
  const image = 'registry.example/factory-run@sha256:0123456789abcdef'
  const p = phaseProject({ sandbox: { mode: 'container', image }, limits: { memoryMB: 2048, cpus: 2, pids: 300 } })
  try {
    let seen
    await runPhase(p.directory, 'app-1', {
      overrides: { containerProbe: () => ({ state: 'ready', engine: 'podman' }), limiterProbe: () => assert.fail('the engine limits'), spawn: async (_r, invocation) => { seen = invocation; return { exit: 0, timedOut: false } } },
    })
    const argv = seen.wrap([process.execPath, '-e', '0'])
    const flag = (name) => argv[argv.indexOf(name) + 1]
    assert.deepEqual([flag('--memory'), flag('--cpus'), flag('--pids-limit')], ['2048m', '2', '300'])
    assert.equal(seen.limitPrefix, undefined)
  } finally {
    p.restore()
  }
})

// Opt-in: FACTORY_TEST_LIMITS=1 and a working systemd-run --user or prlimit. A runaway runner allocates memory without end;
// under memoryMB it must be killed long before it reaches 1.5 GiB.
const limiter = process.env.FACTORY_TEST_LIMITS === '1' ? probeLimiter() : undefined
const skipLimits = process.env.FACTORY_TEST_LIMITS !== '1' ? 'set FACTORY_TEST_LIMITS=1 to kill a real runaway runner' : limiter.limiter === 'none' ? `no limiter here: ${limiter.detail}` : false

test(`real limits: a runaway runner is killed under memoryMB (${limiter?.limiter ?? 'not probed'})`, { skip: skipLimits, timeout: 120000 }, async () => {
  const dir = tempDir()
  try {
    const runaway = "const hold = []; let mb = 0; for (;;) { hold.push(Buffer.alloc(16 * 1024 * 1024, 1)); mb += 16; if (mb >= 1536) { console.log('REACHED ' + mb); process.exit(0) } }"
    const attempt = async (limits) => {
      const decision = decideLimits({ ...limits, required: false }, () => limiter)
      const logPath = join(dir, `run-${Object.keys(limits).length}.log`)
      const result = await spawnRunner({ command: [process.execPath, '-e', runaway], stdin: false, host: 'command' }, {
        env: process.env, timeoutSeconds: 90, logPath, prompt: '', promptFile: '', issue: 'x', phase: 'building', directory: dir, agent: 'factory',
        ...(decision.prefix ? { limitPrefix: decision.prefix } : {}),
      })
      return { result, log: existsSync(logPath) ? readFileSync(logPath, 'utf8') : '' }
    }
    const free = await attempt({})
    assert.match(free.log, /REACHED 1536/, 'without limits the runner finishes its allocation')
    const capped = await attempt({ memoryMB: 256 })
    assert.doesNotMatch(capped.log, /REACHED/, 'under 256 MiB it never gets there')
    assert.notEqual(capped.result.exit, 0, `it was killed: ${JSON.stringify(capped.result)}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
