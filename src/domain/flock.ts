import { daysBetween } from './dates'
import type { Batch, BirdMovement, EggLog } from './schemas'

const INCREASES = new Set<BirdMovement['kind']>(['placement', 'addition', 'transfer_in', 'adjust_in'])

/** +1/-1 effect of a movement on the live count; a reversal has the opposite effect of its kind. */
export function birdSign(m: Pick<BirdMovement, 'kind' | 'reverses_id'>): 1 | -1 {
  const natural = INCREASES.has(m.kind) ? 1 : -1
  return (m.reverses_id ? -natural : natural) as 1 | -1
}

/** closing = opening + additions + transfers in − deaths − culls − sales − transfers out (± audited adjustments). */
export function liveBirds(movements: readonly BirdMovement[], asOf?: string): number {
  let total = 0
  for (const m of movements) if (!asOf || m.event_date <= asOf) total += birdSign(m) * m.quantity
  return total
}

/** Net quantity of the given kinds after reversals. */
export function netBirds(movements: readonly BirdMovement[], kinds: readonly BirdMovement['kind'][], from?: string, to?: string): number {
  let total = 0
  for (const m of movements) {
    if (!kinds.includes(m.kind) || (from && m.event_date < from) || (to && m.event_date > to)) continue
    total += m.reverses_id ? -m.quantity : m.quantity
  }
  return total
}

export interface Mortality { deaths: number; denominator: number; percent: number | null; hasLateAdditions: boolean }
/**
 * Cumulative deaths ÷ (birds placed + added + transferred in) × 100. Culls are
 * reported separately and not counted as deaths.
 */
export function mortality(movements: readonly BirdMovement[], asOf?: string): Mortality {
  const deaths = netBirds(movements, ['death'], undefined, asOf)
  const placed = netBirds(movements, ['placement'], undefined, asOf)
  const later = netBirds(movements, ['addition', 'transfer_in'], undefined, asOf)
  const denominator = placed + later
  return { deaths, denominator, percent: denominator > 0 ? (deaths / denominator) * 100 : null, hasLateAdditions: later > 0 }
}

export function ageInDays(batch: Pick<Batch, 'hatch_date' | 'arrival_date'>, on: string): number | null {
  const start = batch.hatch_date ?? batch.arrival_date
  if (!start) return null
  const days = daysBetween(start, on)
  return days < 0 ? null : days
}

/**
 * The first date on which the running balance goes below zero, or null.
 * Checking only today's total would let a back-dated entry create an
 * impossible history.
 */
export function firstNegativeDate(movements: readonly BirdMovement[]): string | null {
  const byDate = new Map<string, number>()
  for (const m of movements) byDate.set(m.event_date, (byDate.get(m.event_date) ?? 0) + birdSign(m) * m.quantity)
  let running = 0
  for (const d of [...byDate.keys()].sort()) {
    running += byDate.get(d)!
    if (running < 0) return d
  }
  return null
}

export function saleableEggs(e: Pick<EggLog, 'total' | 'cracked' | 'dirty' | 'rejected'>): number {
  return e.total - e.cracked - e.dirty - e.rejected
}
export function netEggs(logs: readonly EggLog[], from?: string, to?: string) {
  const out = { total: 0, saleable: 0, cracked: 0, dirty: 0, rejected: 0 }
  for (const e of logs) {
    if ((from && e.log_date < from) || (to && e.log_date > to)) continue
    const s = e.reverses_id ? -1 : 1
    out.total += s * e.total
    out.cracked += s * e.cracked
    out.dirty += s * e.dirty
    out.rejected += s * e.rejected
    out.saleable += s * saleableEggs(e)
  }
  return out
}

/**
 * eggs ÷ hen-days × 100, over days that have an egg record. The denominator is
 * all live birds in the batch at each day's close, because hens are not counted
 * separately; null when there is nothing to divide.
 */
export function henDayPercent(logs: readonly EggLog[], movements: readonly BirdMovement[], from: string, to: string, numerator: 'total' | 'saleable'): { percent: number | null; days: number; averageBirds: number } {
  const active = logs.filter((e) => e.log_date >= from && e.log_date <= to)
  const reversed = new Set(active.map((e) => e.reverses_id))
  const dates = new Set(active.filter((e) => !e.reverses_id && !reversed.has(e.id)).map((e) => e.log_date))
  let birdDays = 0
  for (const d of dates) birdDays += liveBirds(movements, d)
  const eggs = netEggs(logs, from, to)[numerator]
  return { percent: birdDays > 0 ? (eggs / birdDays) * 100 : null, days: dates.size, averageBirds: dates.size ? birdDays / dates.size : 0 }
}
