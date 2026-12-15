import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calcTotal } from '../src/total.js'
import { invoice } from '../src/invoice.js'
import { summary } from '../src/report.js'

test('calcTotal adds tax', () => {
  assert.equal(calcTotal([{ amount: 10 }, { amount: 5 }], 0.1), 16.5)
})

test('invoice and summary use the total', () => {
  const item = invoice('ada', [{ amount: 3 }], 0)
  assert.equal(item.total, 3)
  assert.equal(summary([item]), 'ada: 3')
})
