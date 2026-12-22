import { addDays, daysBetween } from './dates'
import { ageInDays, liveBirds, netBirds, netEggs } from './flock'
import { netStock } from './inventory'
import { fromMilli } from './units'
import type { Batch, BirdMovement, EggLog, GrowthProfile, InventoryItem, StockMovement, WeightSample } from './schemas'

/**
 * Weighing, growth and feed conversion.
 *
 * Weighing is taken to happen in the morning before feeding. So between two
 * weighings, feed is counted from the first weighing day up to the day before
 * the second, and birds are counted as they stood that morning.
 */

/** Fewer birds than this say too little about a flock for feed conversion or evenness. */
export const MIN_SAMPLE = 10
/** Plausible weight of one bird, in grams. Outside it, the unit was probably mistaken. */
export const BIRD_GRAMS = { min: 10, max: 15_000 }
/** How long a weighing keeps the "below target" alert alive. */
export const WEIGHT_ALERT_DAYS = 14

export interface Weighing {
  date: string; birds: number; averageG: number
  /** Share of birds within 10% of the average, and spread; only from individual weights of a large enough sample. */
  uniformity: number | null; cv: number | null
  samples: WeightSample[]
}
/** Valid weighings of a flock, oldest first. Samples taken on one day count as one weighing. */
export function weighings(batchId: string, samples: readonly WeightSample[]): Weighing[] {
  const reversed = new Set(samples.map((s) => s.reverses_id))
  const days = new Map<string, WeightSample[]>()
  for (const s of samples) if (s.batch_id === batchId && !s.reverses_id && !reversed.has(s.id)) days.set(s.sample_date, [...(days.get(s.sample_date) ?? []), s])
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => {
    const birds = rows.reduce((n, s) => n + s.birds, 0)
    const averageG = rows.reduce((n, s) => n + s.total_g, 0) / birds
    const each = rows.every((s) => s.method === 'individual') ? rows.flatMap((s) => s.weights_g) : []
    const enough = each.length >= MIN_SAMPLE
    const sd = enough ? Math.sqrt(each.reduce((n, w) => n + (w - averageG) ** 2, 0) / (each.length - 1)) : 0
    return {
      date, birds, averageG, samples: rows,
      uniformity: enough ? (each.filter((w) => Math.abs(w - averageG) <= averageG * 0.1).length / each.length) * 100 : null,
      cv: enough ? (sd / averageG) * 100 : null,
    }
  })
}

const at = (batchId: string, birds: readonly BirdMovement[]) => birds.filter((m) => m.batch_id === batchId)
/** Birds in the house on the morning of a day; on arrival day, the birds that arrived. */
export function birdsOnMorning(movements: readonly BirdMovement[], date: string): number {
  return liveBirds(movements, addDays(date, -1)) + netBirds(movements, ['placement'], date, date)
}
/** Birds from elsewhere change the average without growing, so weighings either side of them cannot be compared. */
export function birdsJoined(movements: readonly BirdMovement[], from: string, to: string): boolean {
  return netBirds(movements, ['addition', 'transfer_in'], from, to) > 0 || netBirds(movements, ['placement'], addDays(from, 1), to) > 0
}
/** Average gain in grams per bird per day; null when the two weighings are not comparable. */
export function dailyGain(batchId: string, a: Weighing, b: Weighing, birds: readonly BirdMovement[]): number | null {
  const days = daysBetween(a.date, b.date)
  return days < 1 || birdsJoined(at(batchId, birds), a.date, b.date) ? null : (b.averageG - a.averageG) / days
}

export type NoFcr = 'one_weighing' | 'joined' | 'sample' | 'laying' | 'no_birds' | 'feed' | 'no_gain'
export type Fcr =
  | { ok: true; from: string; to: string; days: number; feedKg: number; gainKg: number; fcr: number; adjusted: number; estimated: boolean }
  | { ok: false; from: string | null; to: string | null; reason: NoFcr; values: Record<string, number> }
export interface GrowthRecords { birds: readonly BirdMovement[]; stock: readonly StockMovement[]; items: readonly InventoryItem[]; eggs: readonly EggLog[]; weights: readonly WeightSample[] }

/**
 * Feed conversion between two weighings, or the reason it cannot be known.
 *
 * fcr      = feed ÷ (live weight at the end + weight of birds sold or moved out − live weight at the start).
 *            Dead and culled birds ate feed but add nothing.
 * adjusted = the same, but the weight of dead and culled birds is added too.
 *
 * Birds that left are valued at the average weight for that day, on a straight
 * line between weighings. A count correction is taken to mean that the count at
 * the start was wrong by the same number.
 */
export function feedConversion(batchId: string, r: GrowthRecords, from?: string, to?: string): Fcr {
  const all = weighings(batchId, r.weights)
  const a = from ? all.find((w) => w.date === from) : all[0]
  const b = to ? all.find((w) => w.date === to) : all.at(-1)
  if (!a || !b || a.date >= b.date) return { ok: false, from: a?.date ?? null, to: null, reason: 'one_weighing', values: {} }
  const no = (reason: NoFcr, values: Record<string, number> = {}): Fcr => ({ ok: false, from: a.date, to: b.date, reason, values })
  const last = addDays(b.date, -1)
  const days = daysBetween(a.date, b.date)
  const birds = at(batchId, r.birds)
  if (birdsJoined(birds, a.date, b.date)) return no('joined')
  const start = birdsOnMorning(birds, a.date) + netBirds(birds, ['adjust_in'], a.date, last) - netBirds(birds, ['adjust_out'], a.date, last)
  const end = liveBirds(birds, last)
  if (start <= 0 || end <= 0) return no('no_birds')
  // Weighing a whole small flock is fine.
  if (a.birds < Math.min(MIN_SAMPLE, start) || b.birds < Math.min(MIN_SAMPLE, end)) return no('sample', { n: MIN_SAMPLE })
  if (netEggs(r.eggs.filter((e) => e.batch_id === batchId), a.date, last).total > 0) return no('laying')

  const feedItems = new Set(r.items.filter((i) => i.category === 'feed').map((i) => i.id))
  const feed = r.stock.filter((m) => m.batch_id === batchId && feedItems.has(m.item_id))
  const dates = Array.from({ length: days }, (_, i) => addDays(a.date, i))
  const missing = dates.filter((d) => netStock(feed, ['issue'], d, d) <= 0).length
  if (missing > 0) return no('feed', { n: missing, days })
  const feedKg = fromMilli(netStock(feed, ['issue'], a.date, last) - netStock(feed, ['return'], a.date, last))

  const between = all.filter((w) => w.date >= a.date && w.date <= b.date)
  const kgOn = (d: string) => {
    const next = between.find((w) => w.date > d)!
    const prev = between.filter((w) => w.date <= d).at(-1)!
    return (prev.averageG + ((next.averageG - prev.averageG) * daysBetween(prev.date, d)) / daysBetween(prev.date, next.date)) / 1000
  }
  const weightOf = (...kinds: BirdMovement['kind'][]) => dates.reduce((kg, d) => { const n = netBirds(birds, kinds, d, d); return n === 0 ? kg : kg + n * kgOn(d) }, 0)
  const left = weightOf('sale', 'transfer_out')
  const gainKg = (end * b.averageG - start * a.averageG) / 1000 + left
  if (gainKg <= 0 || feedKg <= 0) return no('no_gain')
  return { ok: true, from: a.date, to: b.date, days, feedKg, gainKg, fcr: feedKg / gainKg, adjusted: feedKg / (gainKg + weightOf('death', 'cull')), estimated: left > 0 }
}

/** Feed per bird per day (g) and per egg (g), over the days that have a feed record. */
export function feedUse(batchId: string, r: GrowthRecords, from: string, to: string) {
  const feedItems = new Set(r.items.filter((i) => i.category === 'feed').map((i) => i.id))
  const feed = r.stock.filter((m) => m.batch_id === batchId && feedItems.has(m.item_id))
  const birds = at(batchId, r.birds)
  const eggs = r.eggs.filter((e) => e.batch_id === batchId)
  const net = (a: string, b: string) => fromMilli(netStock(feed, ['issue'], a, b) - netStock(feed, ['return'], a, b))
  const days = [...new Set(feed.map((m) => m.event_date))].filter((d) => d >= from && d <= to && netStock(feed, ['issue'], d, d) > 0)
  const birdDays = days.reduce((n, d) => n + liveBirds(birds, d), 0)
  const onDays = days.reduce((n, d) => n + net(d, d), 0)
  // Only days with both, or a missing record would look like good laying or thrifty feeding.
  const both = days.map((d) => ({ kg: net(d, d), eggs: netEggs(eggs, d, d).total })).filter((d) => d.eggs > 0)
  const laid = both.reduce((n, d) => n + d.eggs, 0)
  return {
    kg: net(from, to), days: days.length,
    perBirdDay: birdDays > 0 ? (onDays * 1000) / birdDays : null,
    perEgg: laid > 0 ? (both.reduce((n, d) => n + d.kg, 0) * 1000) / laid : null,
  }
}

// ---------------------------------------------------------------- targets

/** Target range at an age, on a straight line between the entered ages. Never guessed beyond them. */
export function targetAt(p: Pick<GrowthProfile, 'points'>, age: number): { low: number; high: number } | null {
  const pts = [...p.points].sort((x, y) => x.age_days - y.age_days)
  const next = pts.findIndex((x) => x.age_days >= age)
  if (next < 0) return null
  const b = pts[next]!
  if (b.age_days === age) return { low: b.low_g, high: b.high_g }
  const a = pts[next - 1]
  if (!a) return null
  const k = (age - a.age_days) / (b.age_days - a.age_days)
  return { low: a.low_g + (b.low_g - a.low_g) * k, high: a.high_g + (b.high_g - a.high_g) * k }
}
export type Against = { state: 'below' | 'within' | 'above'; low: number; high: number }
/** Needs the hatch date: birds may arrive at any age, so days since arrival are not their age. */
export function againstTarget(batch: Pick<Batch, 'hatch_date' | 'arrival_date'>, w: Weighing, profile: GrowthProfile | undefined): Against | null {
  const age = batch.hatch_date ? ageInDays(batch, w.date) : null
  const target = profile && age !== null ? targetAt(profile, age) : null
  return target && { ...target, state: w.averageG < target.low ? 'below' : w.averageG > target.high ? 'above' : 'within' }
}
