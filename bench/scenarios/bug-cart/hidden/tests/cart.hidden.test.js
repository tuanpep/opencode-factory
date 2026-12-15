import assert from 'node:assert/strict'
import { test } from 'node:test'
import { total } from '../src/cart.js'

test('hidden: percent coupon applies once', () => {
  assert.equal(total([{ price: 100, quantity: 2 }], 'SAVE10'), 180)
})

test('hidden: amount coupon applies once', () => {
  assert.equal(total([{ price: 20, quantity: 1 }], 'FIVEOFF'), 15)
})

test('hidden: unknown coupon changes nothing', () => {
  assert.equal(total([{ price: 20, quantity: 1 }], 'NOPE'), 20)
})
