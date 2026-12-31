import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { holdoutReach, resolveHoldout } from '../dist/core/holdout.js'
import { phaseEnvironment } from '../dist/core/run-env.js'
import { DEFAULT_HARD_GUARDED_PATHS, parseFactoryConfig, readFactoryConfig, resolveHardGuardedPaths, uncommittedConfigNote, withConfigNote } from '../dist/core/config.js'

function repo(config) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-config-'))
  const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
  run('init', '-q', '-b', 'main')
  run('config', 'user.name', 'Test')
  run('config', 'user.email', 'test@example.com')
  run('config', 'commit.gpgsign', 'false')
  writeFileSync(join(dir, 'README.md'), 'hi\n')
  if (config !== undefined) writeFileSync(join(dir, 'factory.json'), typeof config === 'string' ? config : `${JSON.stringify(config, null, 2)}\n`)
  run('add', '.')
  run('commit', '-q', '-m', 'init')
  return { dir, run, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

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

test('maxReviewRounds defaults to two and accepts only whole numbers from one to ten', () => {
  const parse = (maxReviewRounds) => parseFactoryConfig(JSON.stringify({ maxReviewRounds }), { requireTest: false })
  assert.equal(parse().maxReviewRounds, 2)
  assert.equal(parse(1).maxReviewRounds, 1)
  assert.equal(parse(10).maxReviewRounds, 10)
  for (const invalid of [0, 1.5, 11, '2']) assert.throws(() => parse(invalid), /maxReviewRounds/)
})

test('phase limits are bounded and only read from committed config', (t) => {
  const testCommand = ['npm', 'test', '{test}']
  const phaseLimits = { triage: { maxAttempts: 1 }, planning: { phaseTimeoutSeconds: 86400 }, building: { maxAttempts: 10 }, review: { phaseTimeoutSeconds: 60 } }
  const r = repo({ test: testCommand, phaseLimits })
  t.after(r.cleanup)
  writeFileSync(join(r.dir, 'factory.json'), JSON.stringify({ test: testCommand, phaseLimits: { review: { maxAttempts: 3 } } }))
  const config = readFactoryConfig(r.dir)
  assert.deepEqual(config.phaseLimits, phaseLimits)
  assert.equal(config.maxAttempts, 2)
  assert.equal(config.phaseTimeoutSeconds, 3600)
  r.run('commit', '-q', '-am', 'change phase limits')
  assert.deepEqual(readFactoryConfig(r.dir).phaseLimits, { review: { maxAttempts: 3 } })
  assert.equal(Object.hasOwn(parseFactoryConfig('{}', { requireTest: false }), 'phaseLimits'), false)

  const parse = (phaseLimits) => parseFactoryConfig(JSON.stringify({ phaseLimits }), { requireTest: false })
  for (const invalid of [null, [], 'review', { intake: {} }, { build: {} }, { review: null }, { review: { timeoutSeconds: 60 } }]) {
    assert.throws(() => parse(invalid), /phaseLimits/)
  }
  for (const invalid of [0, 11, 1.5, '2', null]) assert.throws(() => parse({ review: { maxAttempts: invalid } }), /phaseLimits\.review\.maxAttempts/)
  for (const invalid of [59, 86401, 60.5, '60', null]) assert.throws(() => parse({ review: { phaseTimeoutSeconds: invalid } }), /phaseLimits\.review\.phaseTimeoutSeconds/)
})

test('hardGuardedPaths defaults, extends the defaults, and drops one only with a "!" entry', () => {
  const base = { test: ['npm', 'test', '{test}'] }
  const parse = (extra) => parseFactoryConfig(JSON.stringify({ ...base, ...extra }), { requireTest: false })
  assert.deepEqual(parse({}).hardGuardedPaths, DEFAULT_HARD_GUARDED_PATHS)
  assert.deepEqual(DEFAULT_HARD_GUARDED_PATHS, ['.github/workflows/**', '.github/actions/**', 'factory.json', '.opencode/**', '.beads/**'])
  assert.deepEqual(parse({ hardGuardedPaths: ['deploy/**'] }).hardGuardedPaths, [...DEFAULT_HARD_GUARDED_PATHS, 'deploy/**'])
  assert.deepEqual(parse({ hardGuardedPaths: ['!.beads/**', 'deploy/**'] }).hardGuardedPaths, ['.github/workflows/**', '.github/actions/**', 'factory.json', '.opencode/**', 'deploy/**'])
  assert.deepEqual(resolveHardGuardedPaths(['.opencode/**', 'x/**', 'x/**']).filter((entry) => entry === '.opencode/**' || entry === 'x/**'), ['.opencode/**', 'x/**'], 'entries are not repeated')
  assert.throws(() => parse({ hardGuardedPaths: 'deploy/**' }), /hardGuardedPaths must list path globs/)
})

test('holdout: the path must sit outside the repository and the worktree root, and {holdout} is substituted', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-holdout-'))
  const repo = join(root, 'repo')
  mkdirSync(repo)
  try {
    const parse = (holdout) => parseFactoryConfig(JSON.stringify({ test: ['t', '{test}'], holdout }), {}).holdout
    const outside = parse({ command: ['npm', 'run', 'holdout', '--', '{holdout}'], path: '../repo-holdout' })
    const resolved = resolveHoldout(outside, repo)
    assert.equal(resolved.path, join(root, 'repo-holdout'))
    assert.deepEqual(resolved.command, ['npm', 'run', 'holdout', '--', join(root, 'repo-holdout')])
    assert.equal(resolved.env.FACTORY_HOLDOUT, resolved.path)
    assert.throws(() => resolveHoldout(parse({ command: ['x'], path: 'holdout' }), repo), /inside the repository/)
    assert.throws(() => resolveHoldout(parse({ command: ['x'], path: '.' }), repo), /inside the repository/)
    assert.throws(() => resolveHoldout(parse({ command: ['x'], path: '../repo-factory/h' }), repo), /inside the worktree root/)
    assert.throws(() => resolveHoldout(parse({ command: ['x'], path: '..' }), repo), /contains the repository/)
    assert.throws(() => parse({ command: [], path: 'x' }), /holdout\.command/)
    assert.throws(() => parse({ command: ['x'] }), /holdout/)
    assert.equal(parse(undefined), undefined)
    // A tracked symlink into the holdout stops a phase from starting; an ordinary tree passes.
    mkdirSync(join(root, 'repo-holdout'))
    assert.equal(holdoutReach(outside, repo, repo), undefined)
    execFileSync('git', ['init', '-q', repo])
    if (process.platform === 'win32') {
      // A junction needs no symlink privilege. Stage the tracked link explicitly, not its contents.
      symlinkSync(resolved.path, join(repo, 'peek'), 'junction')
      const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: '../repo-holdout', encoding: 'utf8' }).trim()
      execFileSync('git', ['update-index', '--add', '--cacheinfo', `120000,${blob},peek`], { cwd: repo })
    } else {
      symlinkSync('../repo-holdout', join(repo, 'peek'))
      execFileSync('git', ['add', '-A'], { cwd: repo })
    }
    assert.match(holdoutReach(outside, repo, repo), /peek is a symlink into the holdout path/)
    assert.equal(holdoutReach(outside, repo, join(root, 'repo-holdout')) !== undefined, true)
    assert.equal(phaseEnvironment({ FACTORY_HOLDOUT: '/x', PATH: '/bin' }, 'allowlist').env.FACTORY_HOLDOUT, undefined)
    assert.equal(phaseEnvironment({ FACTORY_HOLDOUT: '/x' }, 'scrub', ['FACTORY_HOLDOUT']).env.FACTORY_HOLDOUT, undefined)
    for (const policy of ['scrub', 'allowlist']) {
      const out = phaseEnvironment({ FACTORY_APPROVER_DIR: '/x', FACTORY_APPROVER_KEY: 'k', FACTORY_RUN: '1', PATH: '/bin' }, policy, ['FACTORY_APPROVER_DIR', 'FACTORY_APPROVER_KEY'])
      assert.equal(out.env.FACTORY_APPROVER_DIR, undefined, policy)
      assert.equal(out.env.FACTORY_APPROVER_KEY, undefined, policy)
      assert.deepEqual(out.removed, ['FACTORY_APPROVER_DIR', 'FACTORY_APPROVER_KEY'])
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('models and review are optional, checked, and absent from the config when unset', () => {
  const parse = (value) => parseFactoryConfig(JSON.stringify(value), { requireTest: false })
  const plain = parse({ runner: 'opencode', autoApprove: true, review: 'always' })
  assert.ok(!('models' in plain) && !('review' in plain), 'approval fingerprints stay the same')
  assert.deepEqual(parse({ runner: 'opencode', models: { building: 'acme/fast', review: 'acme/deep#high' } }).models, { building: 'acme/fast', review: 'acme/deep#high' })
  assert.throws(() => parse({ models: { building: '--auto' } }), /models.building must be/)
  assert.throws(() => parse({ models: { ship: 'a/b' } }), /models must be an object keyed by/)
  assert.throws(() => parse({ runner: { command: ['x', '{prompt}'] }, models: { building: 'a/b' } }), /models needs "runner": "opencode"/)
  assert.throws(() => parse({ models: { review: 'a/b' }, shadowReview: true }), /cannot be combined with shadowReview/)
  assert.throws(() => parse({ review: 'risky' }), /needs "autoApprove": true/)
  assert.throws(() => parse({ review: 'never', autoApprove: true }), /review must be/)
})
