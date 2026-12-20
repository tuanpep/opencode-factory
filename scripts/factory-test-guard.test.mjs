import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testGuardFindings } from '../dist/core/test-guard.js'

// A one-file unified diff with --unified=0 hunks.
const diff = (file, removed = [], added = []) =>
  `diff --git a/${file} b/${file}\nindex 1..2 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,${removed.length} +1,${added.length} @@\n${[...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join('\n')}\n`
const rules = (text, options) => testGuardFindings(text, options).map((finding) => `${finding.file}:${finding.rule}`)

test('rule 1: more assertions removed than added is flagged, per language', () => {
  assert.deepEqual(rules(diff('tests/a.test.ts', ['expect(a).toBe(1)', 'expect(b).toBe(2)'], ['expect(a).toBe(1)'])), ['tests/a.test.ts:assertions'])
  assert.deepEqual(rules(diff('tests/a.test.mjs', ['assert.equal(a, 1)', 't.is(b, 2)'], [])), ['tests/a.test.mjs:assertions'])
  assert.deepEqual(rules(diff('tests/test_a.py', ['    assert a == 1', '    self.assertEqual(b, 2)'], ['    assert a == 1'])), ['tests/test_a.py:assertions'])
  assert.deepEqual(rules(diff('pkg/a_test.go', ['\trequire.Equal(t, 1, a)', '\tt.Fatalf("bad")'], ['\trequire.Equal(t, 1, a)'])), ['pkg/a_test.go:assertions'])
  // Negatives: a rewrite that keeps the count, a net gain, and a non-test file.
  assert.deepEqual(rules(diff('tests/a.test.ts', ['expect(a).toBe(1)'], ['expect(a).toEqual(1)'])), [])
  assert.deepEqual(rules(diff('tests/test_a.py', ['    assert a == 1'], ['    assert a == 1', '    assert b'])), [])
  assert.deepEqual(rules(diff('pkg/a_test.go', ['\tt.Error("x")'], ['\tassert.True(t, ok)'])), [])
  assert.deepEqual(rules(diff('src/a.ts', ['expect(a)'], [])), [])
  // A deleted test file is the deleted-tests guard's business.
  const deleted = 'diff --git a/tests/a.test.ts b/tests/a.test.ts\ndeleted file mode 100644\n--- a/tests/a.test.ts\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-expect(a)\n'
  assert.deepEqual(rules(deleted), [])
})

test('rule 2: an added skip or focus marker is flagged, a removed one is not', () => {
  assert.deepEqual(rules(diff('tests/a.test.ts', [], ["it.skip('x', () => {})"])), ['tests/a.test.ts:skip'])
  assert.deepEqual(rules(diff('tests/a.test.js', [], ["describe.only('x', () => {})"])), ['tests/a.test.js:skip'])
  assert.deepEqual(rules(diff('tests/a.test.js', [], ["xit('x', () => {})"])), ['tests/a.test.js:skip'])
  assert.deepEqual(rules(diff('tests/test_a.py', [], ['@pytest.mark.skip(reason="no")'])), ['tests/test_a.py:skip'])
  assert.deepEqual(rules(diff('tests/test_a.py', [], ['    pytest.skip("no")'])), ['tests/test_a.py:skip'])
  assert.deepEqual(rules(diff('tests/test_a.py', [], ['@unittest.skip("no")'])), ['tests/test_a.py:skip'])
  assert.deepEqual(rules(diff('pkg/a_test.go', [], ['\tt.Skip("no")'])), ['pkg/a_test.go:skip'])
  assert.deepEqual(rules(diff('tests/a.test.ts', ["it.skip('x', () => {})"], ["it('x', () => {})"])), [], 'removing a skip is fine')
  assert.deepEqual(rules(diff('tests/a.test.ts', [], ["it('skips nothing', () => {})"])), [])
  assert.deepEqual(rules(diff('src/a.ts', [], ['list.skip(1)'])), [], 'not a test file')
})

test('rule 3: a lowered coverage threshold is flagged, a raised or unchanged one is not', () => {
  assert.deepEqual(rules(diff('vitest.config.ts', ['      lines: 90,'], ['      lines: 70,'])), ['vitest.config.ts:coverage'])
  assert.deepEqual(rules(diff('package.json', ['    "branches": 80,'], ['    "branches": 60,'])), ['package.json:coverage'])
  assert.deepEqual(rules(diff('.nycrc.json', ['  "statements": 85'], ['  "statements": 80'])), ['.nycrc.json:coverage'])
  assert.deepEqual(rules(diff('pyproject.toml', ['fail_under = 90'], ['fail_under = 50'])), ['pyproject.toml:coverage'])
  assert.deepEqual(rules(diff('.coveragerc', ['fail_under=95'], ['fail_under=94.5'])), ['.coveragerc:coverage'])
  assert.deepEqual(rules(diff('jest.config.js', ['    functions: 80,'], ['    functions: 85,'])), [])
  assert.deepEqual(rules(diff('vitest.config.ts', ['  lines: 80,'], ['  lines: 80,'])), [])
  assert.deepEqual(rules(diff('package.json', ['  "version": "1.0.0"'], ['  "version": "0.9.0"'])), [])
  assert.deepEqual(rules(diff('src/config.ts', ['lines: 90'], ['lines: 10'])), [], 'not a coverage config')
})

test('rule 4: a snapshot change with no source change is flagged, with one it is not', () => {
  const snapshot = diff('src/__snapshots__/a.test.ts.snap', ['exports[`a`] = `1`;'], ['exports[`a`] = `2`;'])
  assert.deepEqual(rules(snapshot), ['src/__snapshots__/a.test.ts.snap:snapshot'])
  assert.deepEqual(rules(diff('tests/out.snap', [], ['new'])), ['tests/out.snap:snapshot'])
  assert.deepEqual(rules(snapshot, { sourceChanged: true }), [])
  assert.equal(testGuardFindings(snapshot)[0].rule, 'snapshot')
})

test('several files in one diff report each file', () => {
  const text = diff('tests/a.test.ts', ['expect(a)'], []) + diff('tests/b.test.ts', [], ['test.skip("b", f)'])
  assert.deepEqual(rules(text), ['tests/a.test.ts:assertions', 'tests/b.test.ts:skip'])
})
