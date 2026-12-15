import assert from 'node:assert/strict'
import { test } from 'node:test'
import { subtotal, total } from '../src/cart.js'

test('subtotal sums price times quantity', () => {
  assert.equal(subtotal([{ price: 10, quantity: 2 }, { price: 5, quantity: 1 }]), 25)
})

test('total without a coupon is the subtotal', () => {
  assert.equal(total([{ price: 40, quantity: 1 }]), 40)
})
