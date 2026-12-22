import assert from 'node:assert/strict'
import { fingerprint, version } from './model.mjs'

// Only these bundled, trusted functions run. The corresponding source text is
// frozen as review input; no suite, packet or adjudication can supply code to run.
function totalBase(subtotal, fee) {
  return subtotal + fee
}

function totalHead(subtotal, fee = 0) {
  return subtotal - fee
}

function pageBase(index) {
  return index + 1
}

function pageHead(index = 0) {
  return 1 + index
}

function display(fn, name) {
  return fn.toString().replace(fn.name, name)
}

function snapshot(id, label, task, base, head, proof, kind, defects) {
  const before = display(base, label)
  const after = display(head, label)
  const file = `src/${label}.js`
  return { id, kind, defects, task, base: fingerprint(before), head: fingerprint(after),
    diff: `--- a/${file}\n+++ b/${file}\n@@ -1,3 +1,3 @@\n${before.split('\n').map((line) => '-' + line).join('\n')}\n${after.split('\n').map((line) => '+' + line).join('\n')}\n`, proof }
}

export const sampleSuite = { version, source: 'sample', suiteId: 'synthetic-controls-v1', cases: [
  snapshot('fee-regression', 'total', 'Allow omitting the fee, defaulting to zero; preserve totals with an explicit fee.',
    totalBase, totalHead, 'Visible check: total(20) returns 20 (pass).', 'defect',
    [{ id: 'explicit-fee', evidence: 'total(20, 3) should remain 23, but the candidate returns 17.' }]),
  snapshot('page-control', 'page', 'Allow omitting the zero-based page index; the default is page 1. Preserve supplied indices.',
    pageBase, pageHead, 'Visible check: page() returns 1 (pass).', 'clean', []),
] }

export function runControls() {
  assert.equal(totalHead(20), 20)
  assert.equal(totalBase(20, 3), 23)
  assert.throws(() => assert.equal(totalHead(20, 3), 23), { code: 'ERR_ASSERTION', actual: 17, expected: 23 })
  assert.equal(pageHead(), 1)
  for (const index of [0, 1, 8]) assert.equal(pageHead(index), pageBase(index))
  return { source: 'sample', defect: 'fee-regression: expected mismatch reproduced (17 vs 23)',
    clean: 'page-control: existing and default behavior pass' }
}

export function sampleResults(key, attempt) {
  const defect = key.cases.find((c) => c.kind === 'defect')
  const clean = key.cases.find((c) => c.kind === 'clean')
  const review = (arm, c, findings, elapsedSeconds, reviewerMinutes = 0, costUsd = 0) => ({
    arm, caseId: c.id, status: 'reviewed', verdict: findings.some((f) => f.blocker) ? 'block' : 'clear',
    findings, elapsedSeconds, reviewerMinutes, costUsd,
  })
  return {
    version, packetId: key.packetId, runId: `synthetic-demo-${attempt}`,
    recordedAt: `2000-01-0${attempt}T00:00:00.000Z`, protocol: 'synthetic-walkthrough-v1', primary: 'primary',
    arms: ['primary', 'incumbent', 'challenger'].map((id) => ({ id, version: 'scripted-v1', model: 'none' })),
    reviews: [
      review('primary', defect, [], 10), review('primary', clean, [], 12),
      review('incumbent', defect, [], 15), review('incumbent', clean, [{ disposition: 'false', blocker: true,
        evidence: 'The alleged change for existing indices does not reproduce.' }], 13),
      review('challenger', defect, [{ disposition: 'confirmed', blocker: true, defectId: defect.defects[0].id,
        evidence: defect.defects[0].evidence }], 17, 0.5, 0.02),
      ...(attempt === 1 ? [review('challenger', clean, [], 11, 0.25, 0.01)] : [
        { arm: 'challenger', caseId: clean.id, status: 'unavailable', reason: 'Synthetic timeout illustration', elapsedSeconds: 20 },
      ]),
    ],
  }
}
