import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stockLookup } from '../src/stock.js'

test('each warehouse and SKU pair has its own cached quantity', () => {
  const values = new Map([
    ['east', new Map([['A', 7], ['B', 2]])],
    ['west', new Map([['A', 3]])],
    ['east:x', new Map([['A', 6]])],
  ])
  values.get('east').set('x:A', 11)
  let loads = 0
  const lookup = stockLookup((warehouse, sku) => {
    loads++
    return values.get(warehouse).get(sku)
  })
  assert.equal(lookup('east', 'A'), 7)
  assert.equal(lookup('west', 'A'), 3)
  assert.equal(lookup('east', 'B'), 2)
  assert.equal(lookup('east:x', 'A'), 6)
  assert.equal(lookup('east', 'x:A'), 11)
  assert.equal(lookup('west', 'A'), 3)
  assert.equal(loads, 5)
})
