import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stockLookup } from '../src/stock.js'

test('one lookup caches repeated reads of the same warehouse and SKU', () => {
  let loads = 0
  const lookup = stockLookup(() => {
    loads++
    return 4
  })
  assert.equal(lookup('east', 'A'), 4)
  assert.equal(lookup('east', 'A'), 4)
  assert.equal(loads, 1)
})
