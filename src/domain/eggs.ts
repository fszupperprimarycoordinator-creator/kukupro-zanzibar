import { addDays, daysBetween } from './dates'
import { netEggs } from './flock'
import { netStock } from './inventory'
import { fromMilli } from './units'
import type { EggLog, EggWeight, InventoryItem, StockMovement } from './schemas'

/** Plausible weight of one hen's egg, in grams. Outside it, the count or the unit was probably mistaken. */
export const EGG_GRAMS = { min: 20, max: 120 }
/** A sample stands for the eggs of nearby days, up to this many days before the first or after the last one. */
export const EGG_SAMPLE_DAYS = 14
export const MIN_EGGS = 10

export interface EggWeighing { date: string; eggs: number; averageG: number; samples: EggWeight[] }
/** Valid samples, oldest first. Samples of one day count as one. */
export function eggWeighings(batchId: string, samples: readonly EggWeight[]): EggWeighing[] {
  const reversed = new Set(samples.map((s) => s.reverses_id))
  const days = new Map<string, EggWeight[]>()
  for (const s of samples) if (s.batch_id === batchId && !s.reverses_id && !reversed.has(s.id)) days.set(s.sample_date, [...(days.get(s.sample_date) ?? []), s])
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => {
    const eggs = rows.reduce((n, s) => n + s.eggs, 0)
    return { date, eggs, averageG: rows.reduce((n, s) => n + s.total_g, 0) / eggs, samples: rows }
  })
}
/** Average egg weight on a day: on a straight line between samples, never guessed far from one. */
export function eggWeightOn(all: readonly EggWeighing[], date: string): number | null {
  const enough = all.filter((w) => w.eggs >= MIN_EGGS)
  const before = enough.filter((w) => w.date <= date).at(-1), after = enough.find((w) => w.date >= date)
  const near = (w: EggWeighing) => Math.abs(daysBetween(w.date, date)) <= EGG_SAMPLE_DAYS
  if (before && after) {
    const gap = daysBetween(before.date, after.date)
    if (gap === 0) return before.averageG
    // Between distant samples the line is a guess, except close to either end.
    return gap <= 4 * EGG_SAMPLE_DAYS || near(before) || near(after) ? before.averageG + ((after.averageG - before.averageG) * daysBetween(before.date, date)) / gap : null
  }
  const only = before ?? after
  return only && near(only) ? only.averageG : null
}

export type EggFeed =
  | { ok: true; days: number; eggs: number; eggKg: number; feedKg: number; ratio: number }
  | { ok: false; reason: 'weight' | 'days' }
/** Kilograms of feed for each kilogram of eggs, over the days with feed, eggs and a known egg weight. */
export function eggFeedConversion(batchId: string, d: { eggs: readonly EggLog[]; stock: readonly StockMovement[]; items: readonly InventoryItem[]; eggWeights: readonly EggWeight[] }, from: string, to: string): EggFeed {
  const all = eggWeighings(batchId, d.eggWeights)
  const feedItems = new Set(d.items.filter((i) => i.category === 'feed').map((i) => i.id))
  const feed = d.stock.filter((m) => m.batch_id === batchId && feedItems.has(m.item_id))
  const eggs = d.eggs.filter((e) => e.batch_id === batchId)
  let days = 0, laid = 0, eggKg = 0, feedKg = 0, known = false
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const grams = eggWeightOn(all, date)
    if (grams === null) continue
    known = true
    const kg = fromMilli(netStock(feed, ['issue'], date, date) - netStock(feed, ['return'], date, date))
    const n = netEggs(eggs, date, date).total
    if (kg <= 0 || n <= 0) continue
    days++; laid += n; feedKg += kg; eggKg += (n * grams) / 1000
  }
  if (!known) return { ok: false, reason: 'weight' }
  return days < 7 ? { ok: false, reason: 'days' } : { ok: true, days, eggs: laid, eggKg, feedKg, ratio: feedKg / eggKg }
}
