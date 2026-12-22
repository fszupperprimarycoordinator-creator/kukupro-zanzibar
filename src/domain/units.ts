/**
 * Money and quantity primitives.
 *
 * Money is a whole number of Tanzanian shillings. Quantities are integers in
 * thousandths of their unit ("milli"), so 12.5 kg is 12500. Neither is ever
 * summed as a floating-point value.
 */
export const MILLI = 1000

export function toMilli(quantity: number): number {
  return Math.round(quantity * MILLI)
}
export function fromMilli(milli: number): number {
  return milli / MILLI
}

/** milli-quantity × whole-shilling price, rounded half up to a whole shilling. */
export function priceOf(quantityMilli: number, unitPriceTzs: number): number {
  return Math.round((quantityMilli * unitPriceTzs) / MILLI)
}

/**
 * Parse what a person typed ("1,250", "12.5", " 40 "). Returns null when it is
 * not a plain non-negative number; callers must treat null as invalid, not 0.
 */
export function parseNumber(text: string): number | null {
  const clean = text.replace(/[\s,]/g, '')
  if (!/^\d+(\.\d+)?$/.test(clean)) return null
  const n = Number(clean)
  return Number.isFinite(n) ? n : null
}

export function formatTzs(amount: number): string {
  return `TZS ${formatInt(amount)}`
}
const minus = (s: string) => (s === '-0' ? '0' : s.replace('-', '−'))
export function formatInt(n: number): string {
  return minus((Math.round(n) || 0).toLocaleString('en-US'))
}
export function formatQty(milli: number, maxDecimals = 2): string {
  return minus(fromMilli(milli).toLocaleString('en-US', { maximumFractionDigits: maxDecimals }))
}
export function formatPercent(value: number | null, decimals = 1): string {
  return value === null ? '-' : `${value.toFixed(decimals)}%`
}
