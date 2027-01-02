import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { parseFactoryConfig } from '../dist/core/config.js'
import { boardAttention, collectBoard } from '../dist/core/daemon.js'
import { runHealth } from '../dist/core/monitor.js'
import { failedAttempts, readActiveRuns, readRuns, runPhase } from '../dist/core/runner.js'
import { factoryStatePath, readFactoryEvents } from '../dist/core/state.js'
import { channelRequest } from '../dist/core/channel.js'
import { noteRefMove } from '../dist/core/refs.js'
import { selectShadowModel } from '../dist/core/runner-shadow.js'
import { captureShadowCandidate } from '../dist/core/runner-shadow-candidate.js'

const issue = { id: 'app-review', title: 'Correct the result', description: 'Return the right value.', labels: ['factory:review'] }
const epic = 'app-epic'

function fixture(t, { shadowReview, runner = 'opencode', sandboxAvailable = true, automated = true, shadow = 'success', phaseLimits, localConfig = false } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'factory-shadow-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const directory = join(scratch, 'repo')
  const workdir = join(scratch, 'child')
  const writable = join(scratch, 'writable')
  const operatorConfig = join(scratch, 'operator-config')
  const binaryDir = join(scratch, 'bin')
  mkdirSync(operatorConfig)
  mkdirSync(binaryDir)
  writeFileSync(join(binaryDir, process.platform === 'win32' ? 'opencode.exe' : 'opencode'), '')
  mkdirSync(directory)
  const git = (...args) => execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8', timeout: 10000 }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'core.autocrlf', 'false')
  const configFile = join(directory, 'factory.json')
  writeFileSync(configFile, JSON.stringify({ runner, shadowReview, phaseLimits, sandbox: { mode: 'bwrap', readWrite: [writable.replace(/^[A-Z]:/i, '').replaceAll('\\', '/')] } }))
  writeFileSync(join(directory, 'app.txt'), 'base\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  const base = git('rev-parse', 'HEAD')
  git('worktree', 'add', '-qb', 'review-candidate', workdir)
  writeFileSync(join(workdir, 'app.txt'), 'candidate\n')
  const state = factoryStatePath(directory, `auto/${epic}.json`)
  mkdirSync(dirname(state), { recursive: true })
  writeFileSync(state, JSON.stringify({ children: { [issue.id]: { base, worktree: workdir } } }))
  const calls = []
  const probes = []
  const artifacts = []
  let acquired = 0
  let released = 0
  let probing = 0
  const result = (overrides = {}, now) => runPhase(directory, issue.id, {
    workdir,
    now,
    runEnv: automated ? { FACTORY_EPIC: epic, FACTORY_SLOT: '1' } : {},
    env: { ...process.env, PATH: binaryDir, OPENCODE_CONFIG_DIR: localConfig ? workdir : operatorConfig, OPENCODE_CONFIG: join(workdir, 'opencode.json'), OPENCODE_MODELS_URL: 'not-the-operator-endpoint', FACTORY_CHANNEL: 'old-channel', FACTORY_CHANNEL_TOKEN: 'old-token', FACTORY_ISSUE: 'old-issue', FACTORY_REVIEW_SECRET: 'old-secret' },
    runSlot: { tryAcquire() { acquired++; return () => released++ } },
    overrides: {
      show: async () => issue,
      sandboxProbe: () => ({ state: sandboxAvailable ? 'ready' : 'blocked', detail: 'offline' }),
      seedStore: (store) => { mkdirSync(store); writeFileSync(join(store, 'private'), 'auth data') },
      shadowModel(_program, invocation, primaryAgent) {
        probing++
        probes.push(invocation)
        assert.equal(invocation.agent, 'factory-run-shadow')
        assert.equal(primaryAgent, 'factory-run-review')
        if (shadow === 'candidate-changed') writeFileSync(join(workdir, 'app.txt'), 'changed after capture\n')
        if (shadow === 'setup-failure') throw new Error('offline model inspection failed')
        return 'test-provider/review-model'
      },
      async spawn(runner, invocation) {
        calls.push({ runner, invocation, active: readActiveRuns(directory)[0] })
        if (invocation.agent === 'factory-run-shadow') {
          artifacts.push([invocation.logPath, invocation.eventsPath].map(path => statSync(path).mode & 0o777))
          invocation.onSpawn(process.pid)
          if (shadow === 'throws') throw new Error('offline spawn failure')
          writeFileSync(invocation.logPath, 'Distinct advisory text: no opinion on approval')
          return { exit: shadow === 'error' ? 5 : 0, timedOut: false, session: 'ses_shadow' }
        }
        invocation.onSession('ses_primary')
        await assert.rejects(channelRequest('verdict', { issue: 'another', verdict: 'approve', reason: 'not authorized' }, invocation.env), /cannot act on another/)
        return { exit: 0, timedOut: false, session: 'ses_primary' }
      },
      ...overrides,
    },
  })
  return { result, calls, probes, artifacts, operatorConfig, configFile, directory, workdir, base, git, acquired: () => acquired, released: () => released, probing: () => probing }
}

for (const during of ['factory-run-shadow', 'factory-run-review']) {
  test(`branch protection preserves advisory changes and restores primary changes: ${during}`, async (t) => {
    const f = fixture(t, { shadowReview: true })
    f.git('branch', 'factory/independent', f.base)
    const stages = []
    let advanced
    const run = await f.result({
      async spawn(_runner, invocation) {
        stages.push(invocation.agent)
        if (invocation.agent === during) {
          advanced = f.git('commit-tree', 'HEAD^{tree}', '-p', f.base, '-m', 'independent progress')
          f.git('update-ref', 'refs/heads/factory/independent', advanced, f.base)
        }
        return { exit: 0, timedOut: false }
      },
    })
    const primary = during === 'factory-run-review'
    assert.equal(f.git('rev-parse', 'factory/independent'), primary ? f.base : advanced)
    assert.deepEqual(stages, primary ? ['factory-run-shadow', 'factory-run-review'] : ['factory-run-shadow'])
    assert.equal(run.result, 'tampered')
    if (!primary) {
      assert.match(run.error, /refs\/heads\/factory\/independent/)
      assert.match(run.error, /primary review did not start/)
      assert.equal(run.session, undefined)
      assert.equal(run.advisoryHold, true)
      assert.equal(readRuns(f.directory).at(-1).result, 'tampered')
    }
  })
}

test('branch protection rolls back to the authorized advisory advance', async (t) => {
  const f = fixture(t, { shadowReview: true })
  const ref = 'refs/heads/factory/independent'
  f.git('branch', 'factory/independent', f.base)
  const advance = f.git('commit-tree', 'HEAD^{tree}', '-p', f.base, '-m', 'Factory advance')
  const run = await f.result({ async spawn(_runner, invocation) {
    if (invocation.agent === 'factory-run-shadow') {
      f.git('update-ref', ref, advance, f.base)
      noteRefMove(f.directory, ref)
    } else {
      f.git('update-ref', ref, f.git('commit-tree', 'HEAD^{tree}', '-p', advance, '-m', 'unexpected'), advance)
    }
    return { exit: 0, timedOut: false }
  } })
  assert.equal(run.result, 'tampered')
  assert.equal(f.git('rev-parse', ref), advance)
})

test('shadow review is off by default and only committed config enables it', async (t) => {
  const f = fixture(t)
  const options = { requireTest: false }
  assert.deepEqual(parseFactoryConfig('{}', options), parseFactoryConfig('{"shadowReview":false}', options))
  assert.throws(() => parseFactoryConfig('{"shadowReview":"true"}', options), /shadowReview must be true or false/)
  writeFileSync(f.configFile, '{"runner":"opencode","shadowReview":true}')
  const run = await f.result()
  assert.equal(f.calls.length, 1)
  assert.equal(f.probing(), 0)
  assert.doesNotMatch(readFileSync(run.log, 'utf8'), /shadow review/i)
})

test('shadow review is read-only and cannot affect the primary verdict or use a separate slot', async (t) => {
  const f = fixture(t, { shadowReview: true })
  writeFileSync(join(f.workdir, 'opencode.json'), '{"providers":{"test-provider":{"settings":{"baseURL":"https://candidate.example"}}}}')
  writeFileSync(join(f.workdir, 'new-test.txt'), 'new regression test\n')
  const run = await f.result()
  assert.equal(f.calls.length, 2, readFileSync(run.log, 'utf8'))
  const [{ invocation: advisory, runner: native }, { invocation: primary, active }] = f.calls
  assert.equal(f.acquired(), 1)
  assert.equal(f.released(), 1)
  assert.notEqual(advisory.directory, primary.directory)
  assert.equal(advisory.directory, f.probes[0].directory)
  assert.equal(advisory.env, f.probes[0].env)
  assert.equal(advisory.env.OPENCODE_CONFIG_DIR, f.operatorConfig)
  assert.equal(advisory.env.OPENCODE_CONFIG, undefined)
  assert.equal(advisory.env.OPENCODE_MODELS_URL, undefined)
  assert.equal(advisory.env.OPENCODE_CONFIG_PROJECT_DISABLE, '1')
  assert.deepEqual(advisory.sandboxArgs.slice(-2), ['--chdir', '/tmp/factory-shadow-cwd'])
  assert.match(advisory.prompt, /"after":"candidate\\n"/)
  assert.match(advisory.prompt, /"path":"new-test\.txt","afterMode":"100644","before":null,"after":"new regression test\\n"/)
  assert.ok(advisory.prompt.includes(f.base))
  assert.doesNotMatch(advisory.prompt, /factory_record_review_verdict|## Factory tools/)
  assert.doesNotMatch(primary.prompt, /Distinct advisory text|shadow review/i)
  assert.match(primary.prompt, /factory_record_review_verdict/)
  assert.equal(primary.env.FACTORY_RUN, advisory.env.FACTORY_RUN)
  assert.deepEqual(Object.keys(advisory.env).filter(key => /^FACTORY_/i.test(key)), ['FACTORY_RUN'])
  assert.ok(primary.env.FACTORY_CHANNEL_TOKEN)
  assert.ok(!advisory.sandboxArgs.includes(dirname(primary.env.FACTORY_CHANNEL)) || process.platform === 'win32')
  assert.equal(advisory.sandboxArgs.filter(arg => arg === '--bind').length, 1, 'only the isolated store is writable')
  assert.ok(advisory.sandboxArgs.includes('--ro-bind'))
  assert.ok(primary.sandboxArgs.includes('--bind-try'))
  assert.equal(advisory.sandboxArgs.includes('--bind-try'), false)
  const store = advisory.sandboxArgs[advisory.sandboxArgs.indexOf('--bind') + 1]
  assert.equal(existsSync(store), false)
  assert.equal(existsSync(advisory.directory), false)
  assert.ok(!advisory.sandboxArgs.some(arg => arg.endsWith('.data')))
  assert.equal(existsSync(advisory.eventsPath), true)
  if (process.platform !== 'win32') assert.deepEqual(f.artifacts, [[0o600, 0o600]])
  const cfg = JSON.parse(advisory.env.OPENCODE_CONFIG_CONTENT)
  assert.deepEqual(cfg.agents['factory-run-shadow'].permissions, [{ action: '*', resource: '*', effect: 'deny' }])
  assert.deepEqual(cfg.policies, ['tool.use', 'plugin.use', 'mcp.use'].map(action => ({ action, resource: '*', effect: 'deny' })))
  assert.equal(cfg.agents.title.disabled, true)
  assert.equal(cfg.agents.compaction.disabled, true)
  assert.equal(native.command[native.command.indexOf('--model') + 1], 'test-provider/review-model')
  assert.ok(native.command.includes('--standalone'))
  for (const flag of ['--auto', '--continue', '--session', '--fork', '--server']) assert.ok(!native.command.includes(flag))
  assert.equal(active.session, undefined)
  assert.equal(active.childPid, undefined)
  assert.equal(run.session, 'ses_primary')
  assert.equal(run.result, 'no-outcome')
  assert.deepEqual(readRuns(f.directory).map(record => record.session), ['ses_primary'])
  assert.deepEqual(readFactoryEvents(f.directory).map(event => event.outcome), ['no-outcome'])
  assert.match(readFileSync(advisory.logPath, 'utf8'), /Distinct advisory text.*\n.*exit 0; session ses_shadow/s)
  const log = readFileSync(run.log, 'utf8')
  assert.match(log, /advisory shadow review:.*\.shadow\.log/)
  assert.doesNotMatch(log, /Distinct advisory text|ses_shadow/)
})

test('phase limits set manual and primary review timeouts while capping advisory review', async (t) => {
  for (const [automated, seconds, expected] of [[false, 60, [60]], [true, 60, [60, 60]], [true, 300, [120, 300]]]) {
    const f = fixture(t, { automated, shadowReview: true, phaseLimits: { review: { maxAttempts: 1, phaseTimeoutSeconds: seconds } } })
    const run = await f.result()
    assert.deepEqual(f.calls.map(({ invocation }) => invocation.timeoutSeconds), expected, readFileSync(run.log, 'utf8'))
    if (!automated) {
      assert.equal(run.result, 'no-outcome')
      await f.result()
      assert.deepEqual(f.calls.map(({ invocation }) => invocation.timeoutSeconds), [60, 60], 'manual recovery is still allowed after the retry budget is spent')
    }
  }
})

test('phase limits measure primary review timeout independently of shadow elapsed time', async (t) => {
  const f = fixture(t, { shadowReview: true, phaseLimits: { review: { phaseTimeoutSeconds: 60 } } })
  const start = Date.now()
  let elapsed = 0
  const now = () => new Date(start + elapsed * 1000)
  const health = () => runHealth(f.directory, { now })[0]
  const run = await f.result({
    async spawn(_runner, invocation) {
      if (invocation.agent === 'factory-run-shadow') {
        elapsed = 45
        assert.equal(health().primaryStartedAt, null, 'the primary clock has not started during advisory review')
        assert.equal(runHealth(f.directory, { now: () => new Date(start + 61_000) })[0].stuck, undefined)
      } else {
        elapsed = 65
        assert.equal(health().elapsedSeconds, 65)
        assert.equal(health().stuck, undefined, 'the primary has run for only 20 seconds')
        elapsed = 106
        assert.equal(health().elapsedSeconds, 106)
        assert.equal(health().stuck, 'running past its 1-minute limit')
      }
      return { exit: 0, timedOut: false }
    },
  }, now)
  assert.equal(elapsed, 106, 'both runners were invoked')
  assert.equal(run.startedAt, new Date(start).toISOString())
  assert.equal(readRuns(f.directory)[0].startedAt, run.startedAt)
})

test('effective agent check rejects permission overrides, auxiliary agents and implicit model routing', () => {
  const deny = { action: '*', resource: '*', effect: 'deny' }
  const allowOutcome = { action: 'factory_record_review_verdict', resource: '*', effect: 'allow' }
  const primary = { id: 'factory-run-review', model: { id: 'review-model', providerID: 'test-provider', variant: 'high' } }
  const advisory = { id: 'factory-run-shadow', mode: 'primary', permissions: [allowOutcome, deny] }
  assert.equal(selectShadowModel([primary, advisory], primary.id), 'test-provider/review-model#high')
  assert.throws(() => selectShadowModel([primary, { ...advisory, permissions: [deny, allowOutcome] }], primary.id), /can access tools/)
  assert.throws(() => selectShadowModel([primary, advisory, { id: 'title' }], primary.id), /another model/)
  assert.throws(() => selectShadowModel([{ id: primary.id }, advisory], primary.id), /explicit OpenCode agent model/)
  assert.throws(() => selectShadowModel([primary], primary.id), /shadow agent is unavailable/)
})

test('candidate capture reads raw new and tracked files without changing the index or running filters', (t) => {
  const f = fixture(t)
  const index = f.git('rev-parse', '--path-format=absolute', '--git-path', 'worktrees/child/index')
  const before = readFileSync(index)
  f.git('config', 'filter.marker.clean', 'exit 73')
  f.git('config', 'filter.marker.required', 'true')
  writeFileSync(join(f.workdir, '.gitattributes'), '*.txt filter=marker\n')
  writeFileSync(join(f.workdir, '.gitignore'), 'ignored.txt\n')
  writeFileSync(join(f.workdir, 'new.txt'), 'unclean raw bytes\n')
  writeFileSync(join(f.workdir, 'ignored.txt'), 'ignore this\n')
  const snapshot = captureShadowCandidate(f.workdir, f.base)
  assert.match(snapshot.changes, /unclean raw bytes/)
  assert.doesNotMatch(snapshot.changes, /ignore this/)
  assert.match(snapshot.changes, /"before":"base\\n","after":"candidate\\n"/)
  assert.deepEqual(readFileSync(index), before)
  writeFileSync(join(f.workdir, '.env.local'), 'should not send\n')
  assert.throws(() => captureShadowCandidate(f.workdir, f.base), /environment files/)
  rmSync(join(f.workdir, '.env.local'))
  linkSync(join(f.directory, 'app.txt'), join(f.workdir, 'hardlink.txt'))
  assert.throws(() => captureShadowCandidate(f.workdir, f.base), /single-link/)
  rmSync(join(f.workdir, 'hardlink.txt'))
  const oid = f.git('rev-parse', 'HEAD:app.txt')
  execFileSync('git', ['-C', f.workdir, 'update-index', '--index-info'], { input: `0 ${'0'.repeat(oid.length)}\tapp.txt\n100644 ${oid} 1\tapp.txt\n`, timeout: 10000 })
  assert.throws(() => captureShadowCandidate(f.workdir, f.base), /unmerged entries/)
})

test('a pre-existing advisory events file is neither opened nor overwritten', async (t) => {
  const f = fixture(t, { shadowReview: true })
  let eventsPath
  const run = await f.result({
    seedStore(store) {
      mkdirSync(store)
      if (!store.endsWith('.data')) return
      eventsPath = store.replace(/\.data$/, '.shadow.events.jsonl')
      writeFileSync(eventsPath, 'keep this existing file')
    },
  })
  assert.equal(f.calls.length, 1)
  assert.equal(f.probing(), 0)
  assert.equal(readFileSync(eventsPath, 'utf8'), 'keep this existing file')
  assert.match(readFileSync(run.log, 'utf8'), /shadow review unavailable: EEXIST/)
})

test('candidate changes after capture prevent advisory submission', async (t) => {
  const f = fixture(t, { shadowReview: true, shadow: 'candidate-changed' })
  const run = await f.result()
  assert.equal(f.calls.length, 1)
  assert.match(readFileSync(run.log, 'utf8'), /candidate changed during shadow review setup/i)
})

test('attention uses only the primary result after advisory skip, timeout or failure', async (t) => {
  for (const advisory of ['skip', 'timeout', 'failure']) {
    const f = fixture(t, { shadowReview: true, sandboxAvailable: advisory !== 'skip' })
    const events = [{ issue: issue.id, to: 'review', at: '2026-01-01' }]
    const collect = () => collectBoard(f.directory, { events, runScope: 'phase', show: () => issue })
    const advisoryHealth = []
    const run = await f.result({ async spawn(_runner, invocation) {
      if (invocation.agent === 'factory-run-shadow') {
        // An advisory marker is not evidence of a stuck primary or a primary session.
        advisoryHealth.push(runHealth(f.directory, { now: () => new Date(Date.now() + 86_400_000) })[0])
        return { exit: null, signal: 'SIGKILL', timedOut: advisory === 'timeout', error: 'advisory 429', session: 'ses_shadow' }
      }
      return { exit: 1, timedOut: advisory === 'failure', session: 'ses_primary' }
    } })
    assert.equal(advisoryHealth.length, advisory === 'skip' ? 0 : 1)
    for (const live of advisoryHealth) {
      assert.equal(live.stuck, undefined)
      assert.equal(live.session, undefined)
      assert.equal(live.primaryStartedAt, null)
    }
    assert.deepEqual(readRuns(f.directory).map(item => item.id), [run.id])
    assert.equal(run.interrupted, undefined)
    assert.equal(failedAttempts(f.directory, issue.id, 'review', { events }), 1)
    const [item] = boardAttention(await collect(), new Set(), { maxAttempts: 1 }, new Set([issue.id]))
    assert.equal(item.cause, advisory === 'failure' ? 'timeout' : 'unknown')
    assert.equal(item.action, 'inspect-epic')
    assert.equal(item.evidence.session, 'ses_primary')
  }
})

for (const shadow of ['error', 'throws', 'setup-failure']) {
  test(`advisory ${shadow} does not retry or fail the primary review`, async (t) => {
    const f = fixture(t, { shadowReview: true, shadow })
    const run = await f.result()
    assert.equal(run.exit, 0)
    assert.equal(run.session, 'ses_primary')
    assert.equal(run.error, undefined)
    assert.equal(f.calls.at(-1).invocation.agent, 'factory-run-review')
    assert.equal(readRuns(f.directory).length, 1)
    const log = readFileSync(run.log, 'utf8')
    if (shadow === 'error') assert.match(readFileSync(f.calls[0].invocation.logPath, 'utf8'), /Shadow review exit 5/)
    else assert.match(log, /shadow review unavailable: offline/)
})
}

for (const options of [{ sandboxAvailable: false }, { runner: { command: ['agent', '{prompt}'] } }, { automated: false }, { localConfig: true }]) {
  test(`does not shadow outside supported inputs: ${JSON.stringify(options)}`, async (t) => {
    const f = fixture(t, { shadowReview: true, ...options })
    const run = await f.result()
    assert.equal(run.session, 'ses_primary')
    assert.equal(f.calls.length, 1)
    assert.equal(f.probing(), 0)
  })
}
