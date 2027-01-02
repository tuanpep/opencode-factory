import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createBudget } from '../bench/budget.mjs'
import { caseSetHash, compare, scoreOf } from '../bench/compare.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const results = (over = {}) => ({ model: 'p/m', score: 0.8, passed: 4, total: 5, tokens: 10, costUsd: 0, caseSetHash: 'abc', overBudget: null, runs: [], ...over })
const baseline = { baselines: { 'p/m': { model: 'p/m', score: 0.8, date: '2026-01-01', caseSetHash: 'abc' } } }

test('budget stops at the cost limit and at the token limit', () => {
  const cost = createBudget({ usd: 1 })
  cost.add({ costUsd: 0.6, inputTokens: 5, outputTokens: 5 })
  assert.equal(cost.exceeded(), undefined)
  cost.add({ costUsd: 0.4 })
  assert.match(cost.exceeded(), /\$1 budget/)
  const tokens = createBudget({ usd: 100, tokens: 100 })
  tokens.add({ inputTokens: 60, outputTokens: 30 })
  assert.equal(tokens.exceeded(), undefined)
  tokens.add({ inputTokens: 10 })
  assert.match(tokens.exceeded(), /100 token budget/)
})

test('a budget with no limits never stops, and bad limits are off', () => {
  const budget = createBudget({ usd: 0, tokens: Number.NaN })
  budget.add({ costUsd: 999, inputTokens: 1e9 })
  assert.equal(budget.exceeded(), undefined)
})

test('compare passes inside the tolerance and fails below it', () => {
  assert.equal(compare(results({ score: 0.8 }), baseline).status, 'pass')
  assert.equal(compare(results({ score: 0.7 }), baseline).status, 'pass')
  assert.equal(compare(results({ score: 0.6 }), baseline).status, 'fail')
  assert.equal(compare(results({ score: 0.6 }), baseline, { tolerance: 0.3 }).status, 'pass')
})

test('compare with no baseline passes and offers a candidate; a changed case set does the same', () => {
  const none = compare(results(), undefined, { now: new Date('2026-02-03T00:00:00Z') })
  assert.equal(none.status, 'no-baseline')
  assert.deepEqual(none.candidate.baselines['p/m'], { model: 'p/m', score: 0.8, date: '2026-02-03', caseSetHash: 'abc' })
  assert.equal(compare(results({ model: 'other/model' }), baseline).status, 'no-baseline')
  const changed = compare(results({ caseSetHash: 'zzz', score: 0 }), baseline)
  assert.equal(changed.status, 'no-baseline')
  assert.ok(changed.candidate.baselines['p/m'])
})

test('compare fails an over-budget run before it looks at the score', () => {
  assert.equal(compare(results({ overBudget: 'cost reached' }), baseline).status, 'over-budget')
})

test('scoreOf and caseSetHash', () => {
  assert.deepEqual(scoreOf([{ passed: true }, { passed: false }]), { score: 0.5, passed: 1, total: 2 })
  assert.equal(scoreOf([]).score, 0)
  assert.match(caseSetHash(), /^[0-9a-f]{16}$/)
})

test('the compare CLI exits 0 without a baseline, 1 below the floor, 3 over budget, and writes the candidate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-compare-'))
  const file = join(dir, 'results.json')
  const run = (data, extra = []) => {
    writeFileSync(file, JSON.stringify(data))
    return spawnSync(process.execPath, [join(root, 'bench/compare.mjs'), file, '--baseline', join(dir, 'baseline.json'), ...extra], { encoding: 'utf8' })
  }
  const first = run(results())
  assert.equal(first.status, 0)
  assert.match(first.stdout, /No baseline/)
  const candidate = JSON.parse(readFileSync(join(dir, 'baseline.candidate.json'), 'utf8'))
  writeFileSync(join(dir, 'baseline.json'), JSON.stringify(candidate))
  assert.equal(run(results({ score: 0.2 })).status, 1)
  assert.equal(run(results({ overBudget: 'cost reached' })).status, 3)
  assert.match(readFileSync(join(dir, 'summary.md'), 'utf8'), /over-budget/)
})

test('the bench workflow never runs on pull requests, is guarded to this repository, and reads only its own names', () => {
  const text = readFileSync(join(root, '.github/workflows/bench.yml'), 'utf8')
  const on = /^on:\n((?: {2,}.*\n|\n)+)/m.exec(text)?.[1] ?? ''
  assert.match(on, /^ {2}workflow_dispatch:/m)
  assert.match(on, /^ {2}schedule:/m)
  assert.doesNotMatch(on, /pull_request/)
  assert.doesNotMatch(text, /^ *pull_request/m)
  assert.match(text, /if: github\.repository == 'tuanpep\/opencode-factory'/)
  assert.match(text, /if: .*\(inputs\.model \|\| vars\.BENCH_MODEL\)/, 'an unconfigured benchmark shows as skipped, not passed')
  assert.match(text, /^permissions:\n {2}contents: read$/m)
  assert.match(text, /^concurrency:\n {2}group: bench$/m)
  assert.match(text, /timeout-minutes: \d+/)
  assert.match(text, /secrets\.BENCH_PROVIDER_API_KEY/)
  assert.match(text, /vars\.BENCH_MODEL/)
  assert.match(text, /vars\.BENCH_BUDGET_USD/)
  assert.doesNotMatch(text, /\t/)
  assert.match(text, /GITHUB_STEP_SUMMARY/)
})
