import { addDays } from './dates'
import type { PriceObservation } from './schemas'

/** After this many days a price is shown as old. */
export const OLD_PRICE_DAYS = 14
export const WINDOWS = [7, 30, 90] as const
/** A line through fewer days would suggest a trend nobody has seen. */
export const MIN_TREND_DAYS = 3

/** Prices of the same thing: same product, size, unit, kind of sale and market. Newest first. */
export interface PriceSeries { key: string; latest: PriceObservation; rows: PriceObservation[] }
const plain = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
export const seriesKey = (p: Pick<PriceObservation, 'product' | 'detail' | 'unit' | 'level' | 'market'>) => [p.product, plain(p.detail), p.unit, p.level, plain(p.market)].join('|')

export function priceSeries(all: readonly PriceObservation[]): PriceSeries[] {
  const groups = new Map<string, PriceObservation[]>()
  for (const p of all) { if (p.status === 'void') continue; const k = seriesKey(p); groups.set(k, [...(groups.get(k) ?? []), p]) }
  return [...groups].map(([key, rows]) => { rows.sort((a, b) => b.observed_on.localeCompare(a.observed_on) || b.created_at.localeCompare(a.created_at)); return { key, rows, latest: rows[0]! } })
    .sort((a, b) => b.latest.observed_on.localeCompare(a.latest.observed_on) || a.key.localeCompare(b.key))
}
export const isOld = (p: PriceObservation, today: string) => p.observed_on <= addDays(today, -OLD_PRICE_DAYS)

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b), m = v.length >> 1
  return v.length % 2 ? v[m]! : Math.round((v[m - 1]! + v[m]!) / 2)
}
export type Trend = { ok: true; points: { date: string; value: number }[]; change: number; percent: number; count: number } | { ok: false; days: number }
/** The middle price of each day on which someone looked, and the change from the first such day to the last. Never a forecast. */
export function priceTrend(rows: readonly PriceObservation[], days: number, today: string): Trend {
  const seen = rows.filter((p) => p.status !== 'void' && p.observed_on > addDays(today, -days) && p.observed_on <= today)
  const dates = [...new Set(seen.map((p) => p.observed_on))].sort()
  if (dates.length < MIN_TREND_DAYS) return { ok: false, days: dates.length }
  const points = dates.map((date) => ({ date, value: median(seen.filter((p) => p.observed_on === date).map((p) => p.price_tzs)) }))
  const change = points.at(-1)!.value - points[0]!.value
  return { ok: true, points, change, percent: (change / points[0]!.value) * 100, count: seen.length }
}
