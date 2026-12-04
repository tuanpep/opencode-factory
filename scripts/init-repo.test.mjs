import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { agentsTemplate, initRepo } from './init-repo.mjs'

test('init creates AGENTS.md once and leaves an existing file unchanged', () => {
  const directory = mkdtempSync(join(tmpdir(), 'opencode-init-'))
  try {
    const created = initRepo(directory)
    assert.equal(created.status, 'created')
    assert.equal(readFileSync(created.path, 'utf8'), agentsTemplate)
    writeFileSync(created.path, 'project rules\n')
    const again = initRepo(directory)
    assert.equal(again.status, 'unchanged')
    assert.equal(readFileSync(again.path, 'utf8'), 'project rules\n')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
