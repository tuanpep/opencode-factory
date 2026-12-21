import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addWorktree, mustGit, prepareIntegration, removeWorktree, resetIntegration, revParse, worktreeRoot } from '../dist/core/worktree.js'
import { syncWithBase } from '../dist/core/auto.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { releaseSingle } from '../dist/core/single.js'
import { saveSingleState } from '../dist/core/single-state.js'

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'factory-owned-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'repo')
  mkdirSync(repo)
  mustGit(repo, ['init', '-q'])
  mustGit(repo, ['-c', 'user.name=test', '-c', 'user.email=t@example.invalid', 'commit', '--allow-empty', '-qm', 'base'])
  return { repo, tip: revParse(repo, 'HEAD'), path: join(worktreeRoot(repo), 'child') }
}

test('cleanup retains foreign checkouts, switched branches, local edits and locked trees', (t) => {
  const { repo, path, tip } = project(t)
  const branch = 'factory-work/child'
  addWorktree(repo, path, branch, tip)
  const file = join(path, 'draft')
  writeFileSync(file, 'keep')
  assert.throws(() => removeWorktree(repo, path, branch), /retain|modified/i)
  assert.equal(readFileSync(file, 'utf8'), 'keep')
  rmSync(file)
  mustGit(path, ['checkout', '-qb', 'different'])
  assert.throws(() => removeWorktree(repo, path, branch), /branch|owner/i)
  mustGit(path, ['checkout', '-q', branch])
  mustGit(repo, ['worktree', 'lock', path])
  assert.throws(() => removeWorktree(repo, path, branch), /locked/i)
  assert.equal(revParse(repo, branch), tip)
  mustGit(repo, ['worktree', 'unlock', path])
  removeWorktree(repo, path, branch)
  assert.equal(revParse(repo, branch), undefined)
  mkdirSync(path)
  mustGit(path, ['init', '-q'])
  writeFileSync(file, 'foreign')
  assert.throws(() => removeWorktree(repo, path, branch), /owner|registered/i)
  assert.equal(readFileSync(file, 'utf8'), 'foreign')
})

test('integration reset preserves edits and refuses an unowned detached worktree', (t) => {
  const { repo, path, tip } = project(t)
  resetIntegration(repo, path, tip)
  const file = join(path, 'draft')
  writeFileSync(file, 'keep')
  assert.throws(() => resetIntegration(repo, path, tip), /retain|modified/i)
  assert.equal(readFileSync(file, 'utf8'), 'keep')
  rmSync(file)
  removeWorktree(repo, path)
  mustGit(repo, ['worktree', 'add', '--detach', path, tip])
  assert.throws(() => resetIntegration(repo, path, tip), /owner/i)
})

test('repeated artifacts keep replacement worktree names bounded', (t) => {
  const { repo, path, tip } = project(t)
  let current = `${path}.integrate`
  resetIntegration(repo, current, tip)
  for (let i = 0; i < 3; i++) {
    const file = join(current, 'report')
    writeFileSync(file, 'keep')
    current = prepareIntegration(repo, current, tip, () => {}, tip)
    assert.equal(readFileSync(file, 'utf8'), 'keep')
    assert.ok(current.length <= `${path}.integrate`.length + 13)
  }
})

test('single release never stages edits in a substituted checkout', (t) => {
  const { repo, path, tip } = project(t)
  const branch = 'factory/child'
  mustGit(repo, ['worktree', 'add', '-b', branch, path, tip])
  writeFileSync(join(path, 'foreign'), 'keep')
  saveSingleState(repo, { issue: 'child', worktree: path, branch, base: tip, hold: 'held' })
  const config = parseFactoryConfig('{"ship":true}', { requireTest: false })
  assert.throws(() => releaseSingle(repo, 'child', 'test', { config }), /ownership/i)
  assert.equal(mustGit(path, ['status', '--porcelain']).trim(), '?? foreign')
  assert.equal(revParse(path, 'HEAD'), tip)
})

for (const change of ['during fetch', 'during checks']) {
  test(`in-place base sync does not write to a switched checkout ${change}`, async (t) => {
    const { repo, path, tip } = project(t)
    mustGit(repo, ['config', 'user.name', 'test'])
    mustGit(repo, ['config', 'user.email', 't@example.invalid'])
    const branch = 'factory/child'
    addWorktree(repo, path, branch, tip)
    writeFileSync(join(path, 'child'), 'child')
    mustGit(path, ['add', '.'])
    mustGit(path, ['commit', '-qm', 'child'])
    const child = revParse(path, 'HEAD')
    writeFileSync(join(repo, 'base'), 'base')
    mustGit(repo, ['add', '.'])
    mustGit(repo, ['commit', '-qm', 'new base'])
    const base = revParse(repo, 'HEAD')
    mustGit(repo, ['update-ref', 'refs/factory/ship-base/child', base])
    mustGit(repo, ['branch', 'foreign', base])
    const switchAway = () => {
      mustGit(path, ['checkout', '-q', 'foreign'])
      if (change === 'during checks') writeFileSync(join(path, 'base'), 'foreign edit')
    }
    const config = parseFactoryConfig('{"ship":true,"integrate":["check"]}', { requireTest: false })
    const result = await syncWithBase({ directory: repo, toplevel: repo, state: { epic: 'child', branch, baseRef: 'main', integration: path }, config, inPlace: path,
      git: async () => { if (change === 'during fetch') switchAway(); return { exit: 0 } },
      runCommand: async () => { if (change === 'during checks') switchAway(); return { exit: 1, output: 'failed' } },
      now: () => new Date(), log: () => {} })
    assert.equal(revParse(repo, 'foreign'), base)
    assert.equal(readFileSync(join(path, 'base'), 'utf8'), change === 'during checks' ? 'foreign edit' : 'base')
    if (change === 'during fetch') assert.equal(revParse(repo, branch), child)
    assert.match(result.reason ?? result.output, /retain|branch|checkout/i)
  })
}
