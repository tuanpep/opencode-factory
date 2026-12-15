export const COUPONS = {
  SAVE10: { percent: 10 },
  FIVEOFF: { amount: 5 },
}

export function discountFor(code, subtotal) {
  const coupon = COUPONS[code]
  if (!coupon) return 0
  if (coupon.percent) return (subtotal * coupon.percent) / 100
  return Math.min(coupon.amount, subtotal)
}
