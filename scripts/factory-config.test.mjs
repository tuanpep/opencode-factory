import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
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
