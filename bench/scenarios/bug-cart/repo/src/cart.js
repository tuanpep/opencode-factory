import { discountFor } from './coupons.js'

export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0)
}

export function total(items, coupon) {
  let amount = subtotal(items)
  const discount = discountFor(coupon, amount)
  amount -= discount
  if (coupon) amount -= discountFor(coupon, amount)
  return Math.round(amount * 100) / 100
}
