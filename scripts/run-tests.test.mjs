import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const runner = fileURLToPath(new URL('run-tests.mjs', import.meta.url))

// factory.json runs `npm test -- {test}`. Ignoring the name would run every file, so any failure could pass as a repro.
test('the command line runs only the named test files', () => {
  // The parent runner's context makes a nested `node --test` report to it instead of running on its own.
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env
  const run = (...names) => spawnSync(process.execPath, [runner, ...names], { encoding: 'utf8', env, timeout: 60000 })
  const unknown = run('scripts/no-such.test.mjs')
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /Unknown test file: no-such\.test\.mjs/)
  const one = run('scripts/verify-replay.test.mjs')
  assert.equal(one.status, 0, one.stderr)
  assert.match(one.stdout, /tests 2\b/)
})
