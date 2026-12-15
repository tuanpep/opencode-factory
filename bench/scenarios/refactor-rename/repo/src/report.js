import { calcTotal } from './total.js'

export function summary(invoices) {
  return invoices.map((item) => `${item.customer}: ${calcTotal(item.lines)}`).join('\n')
}
