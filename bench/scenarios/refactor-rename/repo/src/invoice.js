import { calcTotal } from './total.js'

export function invoice(customer, lines, taxRate) {
  return { customer, lines, total: calcTotal(lines, taxRate) }
}
