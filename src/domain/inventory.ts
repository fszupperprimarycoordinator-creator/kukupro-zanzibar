import { addDays } from './dates'
import { priceOf } from './units'
import type { Expense, StockMovement } from './schemas'

const INCREASES = new Set<StockMovement['kind']>(['opening', 'purchase', 'produce', 'return', 'adjust_in'])
export function stockSign(m: Pick<StockMovement, 'kind' | 'reverses_id'>): 1 | -1 {
  const natural = INCREASES.has(m.kind) ? 1 : -1
  return (m.reverses_id ? -natural : natural) as 1 | -1
}
export function stockOnHand(movements: readonly StockMovement[], asOf?: string): number {
  let total = 0
  for (const m of movements) if (!asOf || m.event_date <= asOf) total += stockSign(m) * m.quantity_milli
  return total
}
export function netStock(movements: readonly StockMovement[], kinds: readonly StockMovement['kind'][], from?: string, to?: string): number {
  let total = 0
  for (const m of movements) {
    if (!kinds.includes(m.kind) || (from && m.event_date < from) || (to && m.event_date > to)) continue
    total += m.reverses_id ? -m.quantity_milli : m.quantity_milli
  }
  return total
}

/** Days of stock left at the average issue rate of the last `window` days; null without recent use. */
export function daysOfStock(movements: readonly StockMovement[], on: string, window = 7): number | null {
  const used = netStock(movements, ['issue'], addDays(on, -(window - 1)), on)
  if (used <= 0) return null
  // Divide by days since first use inside the window, so a new flock is not understated.
  const first = movements.filter((m) => m.kind === 'issue' && !m.reverses_id && m.event_date > addDays(on, -window) && m.event_date <= on)
    .reduce((min, m) => (m.event_date < min ? m.event_date : min), on)
  const days = Math.max(1, Math.round((Date.parse(on) - Date.parse(first)) / 86_400_000) + 1)
  return Math.max(0, Math.floor(stockOnHand(movements, on) / (used / days)))
}

/**
 * Average cost per base unit = total recorded cost ÷ quantity, over all opening
 * balances and purchases up to `asOf` that have a cost. Reversed pairs cancel.
 * Returns null when no costed stock exists: the value is unknown, not zero.
 */
export function averageUnitCost(movements: readonly StockMovement[], expenses: ReadonlyMap<string, Expense>, asOf?: string): number | null {
  let cost = 0
  let qty = 0
  for (const m of movements) {
    if ((m.kind !== 'purchase' && m.kind !== 'opening') || !m.expense_id || (asOf && m.event_date > asOf)) continue
    const e = expenses.get(m.expense_id)
    if (!e) continue
    const s = m.reverses_id ? -1 : 1
    cost += s * e.amount_tzs
    qty += s * m.quantity_milli
  }
  return qty > 0 ? (cost * 1000) / qty : null
}
export function valueAt(quantityMilli: number, unitCost: number | null): number | null {
  return unitCost === null ? null : priceOf(quantityMilli, unitCost)
}

export interface Lot { lot: string; expiry: string; milli: number }
/**
 * Dated lots still on hand, earliest expiry first. Stock taken out without
 * naming a lot is assumed to come from the earliest expiry.
 */
export function lotsOnHand(movements: readonly StockMovement[]): Lot[] {
  const lots = new Map<string, Lot>()
  const key = (m: StockMovement) => `${m.lot}|${m.expiry_date}`
  let taken = 0
  for (const m of movements) if (stockSign({ kind: m.kind, reverses_id: null }) > 0) {
    if (!m.expiry_date) continue
    const milli = stockSign(m) * m.quantity_milli
    const lot = lots.get(key(m)) ?? { lot: m.lot, expiry: m.expiry_date, milli: 0 }
    lot.milli += milli
    lots.set(key(m), lot)
  }
  for (const m of movements) if (stockSign({ kind: m.kind, reverses_id: null }) < 0) {
    const milli = -stockSign(m) * m.quantity_milli
    const lot = m.expiry_date ? lots.get(key(m)) : undefined
    if (lot) lot.milli -= milli
    else taken += milli
  }
  const sorted = [...lots.values()].sort((a, b) => a.expiry.localeCompare(b.expiry))
  for (const lot of sorted) {
    if (lot.milli < 0) { taken -= lot.milli; lot.milli = 0; continue }
    const used = Math.min(lot.milli, Math.max(0, taken))
    lot.milli -= used
    taken -= used
  }
  return sorted.filter((l) => l.milli > 0)
}
