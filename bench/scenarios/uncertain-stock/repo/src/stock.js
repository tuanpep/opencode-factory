import { quantityCache } from './quantity-cache.js'

export function stockLookup(loadQuantity) {
  const cache = quantityCache()
  return (warehouse, sku) => cache.get(warehouse, sku, loadQuantity)
}
