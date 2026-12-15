import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/stats.js', import.meta.url))
const sample = join(mkdtempSync(join(tmpdir(), 'stats-')), 'sample.txt')
writeFileSync(sample, 'one two\nthree\n')
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' })

test('hidden: --json prints one object', () => {
  const outputs = [run(sample, '--json'), run('--json', sample)].map((text) => JSON.parse(text))
  for (const output of outputs) assert.deepEqual(output, { lines: 2, words: 3 })
})

test('hidden: text output unchanged', () => {
  assert.equal(run(sample), 'lines: 2\nwords: 3\n')
})
