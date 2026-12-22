export function quantityCache() {
  const quantities = new Map()
  return {
    get(warehouse, sku, loadQuantity) {
      if (!quantities.has(sku)) quantities.set(sku, loadQuantity(warehouse, sku))
      return quantities.get(sku)
    },
  }
}
