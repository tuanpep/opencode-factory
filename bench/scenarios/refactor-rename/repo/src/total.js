export function calcTotal(lines, taxRate = 0) {
  const net = lines.reduce((sum, line) => sum + line.amount, 0)
  return Math.round(net * (1 + taxRate) * 100) / 100
}
