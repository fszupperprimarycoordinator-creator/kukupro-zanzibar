import { addDays } from './dates'
import type { Batch, BirdMovement, InventoryItem, Sale, SaleItem, StockMovement, Treatment } from './schemas'

/**
 * Withdrawal periods: how long birds or eggs may not be sold after a medicine
 * or vaccine. Days always come from a product label or a veterinarian. This
 * module never supplies one: a period nobody has entered is "unknown", and
 * unknown restricts sales until it is entered.
 */
export type Use = 'meat' | 'egg'
export type Restriction = { treatment: Treatment; rule: 'days'; until: string } | { treatment: Treatment; rule: 'unknown' | 'never'; until: null }
export interface HealthRecords { treatments: readonly Treatment[]; birds: readonly BirdMovement[]; stock: readonly StockMovement[] }

export const BIRD_PRODUCTS: ReadonlySet<SaleItem['product']> = new Set(['live_bird', 'dressed_bird', 'spent_hen'])

interface Exposure { treatment: Treatment; from: string }
/**
 * Treatments that affect a flock: its own, and those given to birds before they
 * were moved in from another flock, following any chain of moves.
 */
export function exposures(batchId: string, r: Pick<HealthRecords, 'treatments' | 'birds'>, before?: string, seen: ReadonlySet<string> = new Set()): Exposure[] {
  if (seen.has(`${batchId}:${before}`)) return []
  const visited = new Set([...seen, `${batchId}:${before}`])
  const reversed = new Set(r.birds.map((m) => m.reverses_id))
  const own = r.treatments.filter((t) => t.batch_id === batchId && t.status === 'active' && (!before || t.start_date <= before)).map((treatment) => ({ treatment, from: treatment.start_date }))
  const moved = r.birds.filter((m) => m.batch_id === batchId && m.kind === 'transfer_in' && m.related_batch_id && !m.reverses_id && !reversed.has(m.id) && (!before || m.event_date <= before))
    .flatMap((m) => exposures(m.related_batch_id!, r, m.event_date, visited).map((e) => ({ treatment: e.treatment, from: e.from > m.event_date ? e.from : m.event_date })))
  const first = new Map<string, Exposure>()
  for (const e of [...own, ...moved]) {
    const known = first.get(e.treatment.id)
    if (!known || e.from < known.from) first.set(e.treatment.id, e)
  }
  return [...first.values()]
}

/** The restriction a treatment places on meat or eggs; null when the label or vet states no waiting time (0 days). */
export function restrictionOf(treatment: Treatment, use: Use): Restriction | null {
  const rule = use === 'meat' ? treatment.meat_rule : treatment.egg_rule
  if (rule !== 'days') return { treatment, rule, until: null }
  const days = (use === 'meat' ? treatment.meat_days : treatment.egg_days) ?? 0
  // Days are counted after the day of the last dose, so a dose given in the
  // evening still gets its full waiting time. Selling may start the day after `until`.
  return days === 0 ? null : { treatment, rule, until: addDays(treatment.last_date, days) }
}
const RANK = { never: 2, unknown: 1, days: 0 }
/** The strictest restriction in force on a date, or null if sale is allowed. */
export function restrictionOn(batchId: string, use: Use, date: string, r: Pick<HealthRecords, 'treatments' | 'birds'>): Restriction | null {
  return exposures(batchId, r)
    .flatMap((e) => { const x = restrictionOf(e.treatment, use); return x && e.from <= date && (x.until === null || date <= x.until) ? [x] : [] })
    .sort((a, b) => RANK[b.rule] - RANK[a.rule] || (b.until ?? '').localeCompare(a.until ?? ''))[0] ?? null
}

/** Restrictions in force on a flock, with birds and eggs joined when the same rule covers both. */
export function restrictionsOn(batch: Pick<Batch, 'id' | 'production_group'>, date: string, r: Pick<HealthRecords, 'treatments' | 'birds'>): { use: Use | 'both'; restriction: Restriction }[] {
  const meat = restrictionOn(batch.id, 'meat', date, r)
  // Broilers are not kept for eggs, so an egg notice would only distract.
  const egg = batch.production_group === 'broiler' ? null : restrictionOn(batch.id, 'egg', date, r)
  if (meat && egg && meat.rule === egg.rule && meat.until === egg.until && meat.treatment.id === egg.treatment.id) return [{ use: 'both', restriction: meat }]
  return [...(meat ? [{ use: 'meat' as const, restriction: meat }] : []), ...(egg ? [{ use: 'egg' as const, restriction: egg }] : [])]
}

/** Ways held eggs can leave stock while still being accounted for. All carry the flock they came from. */
const HELD_OUT = new Set<StockMovement['kind']>(['wastage', 'expiry', 'sale', 'adjust_out'])
const net = (m: StockMovement) => (m.reverses_id ? -m.quantity_milli : m.quantity_milli)
/**
 * Eggs of a flock laid during a withdrawal period and not yet discarded, in
 * thousandths. They stay unsaleable after the period ends. Calculated from the
 * records, so a treatment entered late, or on another phone, still holds them.
 */
export function heldEggs(batchId: string, r: HealthRecords): number {
  const mine = r.stock.filter((m) => m.batch_id === batchId)
  if (!mine.some((m) => m.kind === 'produce')) return 0
  const windows = exposures(batchId, r).flatMap((e) => { const x = restrictionOf(e.treatment, 'egg'); return x ? [{ from: e.from, until: x.until }] : [] })
  if (windows.length === 0) return 0
  const start = windows.reduce((a, w) => (w.from < a ? w.from : a), windows[0]!.from)
  let held = 0
  for (const m of mine) {
    if (m.kind === 'produce' && windows.some((w) => w.from <= m.event_date && (w.until === null || m.event_date <= w.until))) held += net(m)
    else if (m.egg_log_id === null && HELD_OUT.has(m.kind) && m.event_date >= start) held -= net(m)
  }
  return Math.max(0, held)
}
/** Held eggs per flock, largest first. */
export function heldByFlock(r: HealthRecords): { batchId: string; milli: number }[] {
  return [...new Set(r.stock.filter((m) => m.kind === 'produce' && m.batch_id).map((m) => m.batch_id!))]
    .map((batchId) => ({ batchId, milli: heldEggs(batchId, r) })).filter((x) => x.milli > 0).sort((a, b) => b.milli - a.milli)
}
export const isEggItem = (i: Pick<InventoryItem, 'category' | 'base_unit'>) => i.category === 'produce' && i.base_unit === 'egg'

/** Final sales of birds that were under withdrawal on the sale date and were not knowingly accepted. */
export function salesUnderWithdrawal(d: Pick<HealthRecords, 'treatments' | 'birds'> & { sales: readonly Sale[]; saleItems: readonly SaleItem[] }, since: string): { sale: Sale; restriction: Restriction; batchId: string }[] {
  return d.sales.filter((s) => s.status === 'final' && !s.withdrawal_note && s.sale_date >= since).flatMap((sale) => {
    for (const l of d.saleItems) {
      if (l.sale_id !== sale.id || !l.batch_id || !BIRD_PRODUCTS.has(l.product)) continue
      const restriction = restrictionOn(l.batch_id, 'meat', sale.sale_date, d)
      if (restriction) return [{ sale, restriction, batchId: l.batch_id }]
    }
    return []
  })
}
