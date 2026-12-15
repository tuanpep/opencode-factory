import assert from 'node:assert/strict'
import { test } from 'node:test'
import { count } from '../bin/stats.js'

test('count lines and words', () => {
  assert.deepEqual(count('a b\nc\n'), { lines: 2, words: 3 })
})
