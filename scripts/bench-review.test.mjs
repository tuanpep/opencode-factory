import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { exportCases, score } from '../bench/review/model.mjs'
import { renderDashboard } from '../bench/review/dashboard.mjs'
import { runControls, sampleResults, sampleSuite } from '../bench/review/sample.mjs'

test('bundled controls reproduce the labeled regression and pass the clean control', () => {
  assert.match(runControls().defect, /17 vs 23/)
  assert.match(runControls().clean, /pass/)
})

test('blind export uses opaque packet IDs and projects only reviewer inputs', () => {
  const { packet, key } = exportCases(sampleSuite)
  assert.deepEqual(Object.keys(packet), ['version', 'packetId', 'cases'])
  assert.deepEqual(packet.cases.map(Object.keys), Array.from({ length: 2 }, () => ['id', 'task', 'base', 'head', 'diff', 'proof']))
  assert.deepEqual(packet.cases.map((c) => c.id), key.cases.map((c) => c.id))
  assert.doesNotMatch(JSON.stringify(packet), /fee-regression|page-control|explicit-fee|synthetic-controls/)
  const second = exportCases({ ...sampleSuite, cases: [...sampleSuite.cases].reverse() })
  assert.notEqual(second.packet.packetId, packet.packetId)
  assert.equal(key.fixtureFingerprint, second.key.fixtureFingerprint)
  assert.throws(() => exportCases({ ...sampleSuite, cases: [sampleSuite.cases[0]] }), /both defect and clean/)
})

test('scores deduplicated defects, incremental blockers, false clean blocks, medians and total effort', () => {
  const { key } = exportCases(sampleSuite)
  const result = sampleResults(key, 1)
  const row = result.reviews.find((r) => r.arm === 'challenger' && r.verdict === 'block')
  row.findings.push({ ...row.findings[0] })
  const { scores } = score(key, result)
  const challenge = scores.find((a) => a.id === 'challenger')
  assert.equal(challenge.catches, 1)
  assert.equal(challenge.uniqueBlockers, 1)
  assert.equal(challenge.pairedDefectCases, 1)
  assert.deepEqual(challenge.elapsedSeconds, { value: 14, expected: 2, observed: 2 })
  assert.deepEqual(challenge.reviewerMinutes, { value: 0.75, expected: 2, observed: 2 })
  assert.deepEqual(challenge.costUsd, { value: 0.03, expected: 2, observed: 2 })
  const incumbent = scores.find((a) => a.id === 'incumbent')
  assert.equal(incumbent.falseBlockers, 1)
  assert.equal(incumbent.falseCleanBlocks, 1)
  const primary = result.reviews.find((r) => r.arm === 'primary' && r.caseId === row.caseId)
  primary.findings.push({ ...row.findings[0], blocker: false })
  assert.equal(score(key, result).scores.find((a) => a.id === 'challenger').uniqueBlockers, 0)
  primary.findings = [{ disposition: 'unresolved', blocker: false, evidence: 'Needs reproduction' }]
  assert.equal(score(key, result).scores.find((a) => a.id === 'challenger').uniqueBlockers, null)
})

test('missing, unavailable and unresolved inputs are visible and never treated as verified negatives', () => {
  const { key } = exportCases(sampleSuite)
  const result = sampleResults(key, 2)
  const defectId = key.cases.find((c) => c.kind === 'defect').id
  result.reviews = result.reviews.filter((r) => !(r.arm === 'primary' && r.caseId === defectId))
  result.reviews.find((r) => r.arm === 'incumbent' && r.verdict === 'block').findings.push({
    disposition: 'unresolved', blocker: true, evidence: 'Needs confirmation',
  })
  const { scores } = score(key, result)
  const challenge = scores.find((a) => a.id === 'challenger')
  assert.equal(challenge.uniqueBlockers, null)
  assert.equal(challenge.pairedDefectCases, 0)
  assert.equal(challenge.unavailable, 1)
  assert.equal(challenge.reviewedCleanCases, 0)
  assert.deepEqual(challenge.costUsd, { value: 0.02, observed: 1, expected: 2 })
  const primary = scores.find((a) => a.id === 'primary')
  assert.equal(primary.missing, 1)
  assert.equal(primary.reviewedDefectLabels, 0)
  assert.deepEqual(primary.cases.find((c) => c.kind === 'defect').notCaught, [])
  const incumbent = scores.find((a) => a.id === 'incumbent')
  assert.equal(incumbent.unresolved, 1)
  assert.equal(incumbent.falseCleanBlocks, 0)
  const empty = score(key, { ...result, reviews: [] }).scores[0]
  assert.equal(empty.missing, 2)
  assert.deepEqual(empty.costUsd, { value: null, observed: 0, expected: 2 })
})

test('invalid adjudications fail with field-specific errors', () => {
  const { key } = exportCases(sampleSuite)
  const cases = [
    [(r) => { r.packetId = 'stale' }, /packetId/],
    [(r) => { r.recordedAt = '2000-02-30T00:00:00.000Z' }, /recordedAt/],
    [(r) => { r.reviews.push(r.reviews[0]) }, /duplicate/],
    [(r) => { r.reviews[0].caseId = 'foreign-case' }, /unknown packet case/],
    [(r) => { r.reviews[0].arm = 'foreign-arm' }, /\.arm:/],
    [(r) => { r.reviews[0].costUsd = -1 }, /costUsd/],
    [(r) => { r.reviews[0].elapsedSeconds = '1' }, /elapsedSeconds/],
    [(r) => { r.reviews[0].verdict = 'block' }, /agree with blocker/],
    [(r) => { r.reviews[0].findings = [{ disposition: 'confirmed', defectId: 'wrong', blocker: false, evidence: 'x' }] }, /unknown defect/],
    [(r) => { r.reviews[0].command = 'not executed' }, /unexpected field/],
  ]
  for (const [mutate, error] of cases) {
    const result = sampleResults(key, 1)
    mutate(result)
    assert.throws(() => score(key, result), error)
  }
})

test('history groups matching runs chronologically and separates protocol, fixtures, model and provenance', () => {
  const { key } = exportCases(sampleSuite)
  const start = score(key, sampleResults(key, 1))
  const second = exportCases(sampleSuite)
  const result = sampleResults(second.key, 2)
  const later = score(second.key, result)
  assert.equal(start.cohort, later.cohort)
  const protocol = score(second.key, { ...result, runId: 'different-protocol', protocol: 'new-setup' })
  const model = score(second.key, { ...result, runId: 'different-model', arms: result.arms.map((arm) => ({ ...arm, model: 'other' })) })
  const revised = structuredClone(sampleSuite)
  revised.cases[0].proof += ' More proof.'
  const fixture = exportCases(revised)
  const content = score(fixture.key, { ...sampleResults(fixture.key, 1), runId: 'different-fixture' })
  const real = score({ ...key, source: 'real' }, { ...sampleResults(key, 1), runId: 'operator-example' })
  assert.equal(new Set([start, protocol, model, content, real].map((r) => r.cohort)).size, 5)
  const html = renderDashboard([later, real, protocol, content, start, model])
  assert.match(html, /2 saved run\(s\)/)
  assert.ok(html.indexOf('synthetic-demo-1') < html.indexOf('synthetic-demo-2'))
  assert.ok(html.indexOf('operator-example') < html.indexOf('Sample runs'))
  assert.equal((html.match(/<article>/g) ?? []).length, 5)
  assert.throws(() => renderDashboard([start, start]), /duplicate run ID/)
})

test('report escapes untrusted metadata and reasons and never embeds reviewer evidence as markup', () => {
  const payload = `<img src=x onerror="alert(1)">&'</script>`
  const suite = structuredClone(sampleSuite)
  suite.suiteId = payload
  suite.cases[0].id = payload
  const { key } = exportCases(suite)
  const result = sampleResults(key, 2)
  result.protocol = payload
  result.runId = payload
  result.arms[0].model = payload
  result.reviews.at(-1).reason = payload
  const html = renderDashboard([score(key, result)])
  assert.doesNotMatch(html, /<img|<script|<\/script>/i)
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;&amp;&#39;&lt;\/script&gt;/)
  assert.match(html, /default-src 'none'/)
})

test('CLI walks through both modes offline and refuses mismatches and overwrites', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-review-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bench/review.mjs', import.meta.url)), ...args],
    { encoding: 'utf8', timeout: 10000 })
  const ok = (...args) => {
    const result = cli(...args)
    assert.equal(result.status, 0, `${args[0]}: ${result.stderr || result.error}`)
    return result.stdout
  }
  const demo = join(dir, 'sample')
  ok('controls')
  ok('demo', demo)
  const privateDir = join(demo, 'private')
  const reviewerDir = join(dir, 'fresh')
  const keyPath = join(dir, 'key.json')
  const suitePath = join(privateDir, 'suite.json')
  const misplacedDir = join(dir, 'misplaced')
  assert.equal(cli('export', suitePath, misplacedDir, join(misplacedDir, 'key.json')).status, 1)
  assert.equal(existsSync(misplacedDir), false)
  ok('export', suitePath, reviewerDir, keyPath)
  assert.deepEqual(readdirSync(reviewerDir), ['packet.json'])
  assert.equal(cli('export', suitePath, reviewerDir, join(dir, 'other-key.json')).status, 1)
  const adjudicationPath = join(privateDir, 'adjudications-1.json')
  const run = join(dir, 'score.json')
  assert.match(cli('score', keyPath, adjudicationPath, run).stderr, /packetId/)
  assert.equal(existsSync(run), false)
  ok('score', join(privateDir, 'key.json'), adjudicationPath, run)
  const htmlPath = join(dir, 'history.html')
  ok('dashboard', htmlPath, join(privateDir, 'run-2.json'), run)
  const html = readFileSync(htmlPath, 'utf8')
  assert.match(html, /2 saved run\(s\)/)
  assert.match(html, /Real runs \(operator-supplied\)<\/h2><p>No saved runs supplied/)
  assert.equal(cli('dashboard', htmlPath, run).status, 1)
  assert.equal(readFileSync(htmlPath, 'utf8'), html)
  writeFileSync(run, '{"assembled":')
  const invalid = cli('dashboard', join(dir, 'invalid.html'), run)
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /Cannot read JSON/)
})
