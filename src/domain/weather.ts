import { z } from 'zod'
import { dateInZone } from './dates'

/**
 * Reads the "compact" answer of MET Norway's Locationforecast 2.0, as described
 * at docs.api.met.no. Anything the app does not need is ignored; anything it
 * needs that is missing makes the answer unusable rather than guessed.
 */
const period = z.object({ details: z.object({ precipitation_amount: z.number().min(0).optional() }).optional() }).optional()
const answer = z.object({
  properties: z.object({
    meta: z.object({ updated_at: z.iso.datetime({ offset: true }) }),
    timeseries: z.array(z.object({
      time: z.iso.datetime({ offset: true }),
      data: z.object({ instant: z.object({ details: z.object({ air_temperature: z.number().min(-90).max(60), relative_humidity: z.number().min(0).max(110).optional() }) }), next_1_hours: period, next_6_hours: period }),
    })).min(1),
  }),
})
export interface ForecastDay { date: string; low: number; high: number; humidity: number | null; rain: number | null }
export interface Forecast { updatedAt: string; days: ForecastDay[] }

const HOUR = 3_600_000
export function readForecast(json: unknown, now: Date, timeZone: string): Forecast {
  const { meta, timeseries } = answer.parse(json).properties
  const today = dateInZone(now, timeZone)
  const days = new Map<string, { temps: number[]; damp: number[]; rain: number | null }>()
  // Hourly steps change to six-hourly ones; rain already counted by one step must not be counted by the next.
  let counted = 0
  for (const step of [...timeseries].sort((a, b) => Date.parse(a.time) - Date.parse(b.time))) {
    const at = Date.parse(step.time), date = dateInZone(new Date(at), timeZone)
    if (date < today) continue
    const day = days.get(date) ?? { temps: [], damp: [], rain: null }
    days.set(date, day)
    const { air_temperature, relative_humidity } = step.data.instant.details
    day.temps.push(air_temperature)
    if (relative_humidity !== undefined) day.damp.push(relative_humidity)
    const one = step.data.next_1_hours?.details?.precipitation_amount, six = step.data.next_6_hours?.details?.precipitation_amount
    const rain = one ?? six
    if (rain !== undefined && at >= counted) { day.rain = (day.rain ?? 0) + rain; counted = at + (one !== undefined ? 1 : 6) * HOUR }
  }
  return {
    updatedAt: meta.updated_at,
    // The last day is usually cut off, so its highest temperature would be too low.
    days: [...days].filter(([date, d]) => date === today || d.temps.length >= 4).map(([date, d]) => ({
      date, low: Math.round(Math.min(...d.temps)), high: Math.round(Math.max(...d.temps)), humidity: d.damp.length ? Math.min(100, Math.round(Math.max(...d.damp))) : null, rain: d.rain === null ? null : Math.round(d.rain * 10) / 10,
    })),
  }
}
/** About one kilometre: enough for a forecast, and not the farm's door. */
export const coarse = (degrees: number) => Math.round(degrees * 100) / 100
