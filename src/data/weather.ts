import { db, kvGet, kvSet } from './db'
import { coarse, readForecast, type Forecast } from '../domain/weather'

/**
 * Forecast from MET Norway. Off unless whoever publishes the app has accepted
 * the terms and set VITE_WEATHER, and then off on each phone until its user
 * agrees to send a location. Their rules, followed here: no request before the
 * time in `Expires`, no custom headers, only while someone is looking.
 */
export const forecastOffered = (import.meta.env ?? {}).VITE_WEATHER === 'met_norway'
const URL_BASE = 'https://api.met.no/weatherapi/locationforecast/2.0/compact'
const HOUR = 3_600_000

export interface Place { lat: number; lon: number }
export interface SavedForecast { place: Place; forecast: Forecast | null; fetchedAt: number | null; nextAt: number; failed: boolean }
const key = (farmId: string) => `weather:${farmId}`

export const savedForecast = (farmId: string) => kvGet<SavedForecast>(key(farmId))
/** Agreeing and choosing a place are one step; this stays on the phone. */
export const choosePlace = (farmId: string, p: Place) => kvSet(key(farmId), { place: { lat: coarse(p.lat), lon: coarse(p.lon) }, forecast: null, fetchedAt: null, nextAt: 0, failed: false } satisfies SavedForecast)
export const forgetPlace = (farmId: string) => db.kv.delete(key(farmId))

const running = new Set<string>()
/** Asks again only when allowed. A failure keeps the last forecast, with its own time. */
export async function refreshForecast(farmId: string, timeZone: string, now = new Date(), get: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  // Held until the answer and its waiting time are saved, so that two calls never both ask.
  if (running.has(farmId)) return
  running.add(farmId)
  try { await ask(farmId, timeZone, now, get) } finally { running.delete(farmId) }
}
async function ask(farmId: string, timeZone: string, now: Date, get: typeof fetch): Promise<void> {
  const before = await savedForecast(farmId)
  if (!before || now.getTime() < before.nextAt) return
  let next: Partial<SavedForecast>
  try {
    const r = await get(`${URL_BASE}?lat=${before.place.lat}&lon=${before.place.lon}`, { signal: AbortSignal.timeout(20_000), credentials: 'omit', referrerPolicy: 'strict-origin' })
    if (r.status === 203) console.warn('MET Norway has announced the end of this forecast version')
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const expires = Date.parse(r.headers.get('expires') ?? '')
    // A few extra minutes, so that phones do not all ask at the same moment.
    const wait = Math.max(Number.isNaN(expires) ? HOUR : expires - now.getTime(), 10 * 60_000) + Math.random() * 5 * 60_000
    next = { forecast: readForecast(await r.json(), now, timeZone), fetchedAt: now.getTime(), nextAt: now.getTime() + Math.min(wait, 24 * HOUR), failed: false }
  } catch (e) {
    console.warn('No forecast', e)
    // Offline costs them nothing, so ask again soon. An answer with an error means: leave them alone for a while.
    next = { failed: true, nextAt: now.getTime() + (e instanceof TypeError ? 60_000 : HOUR) }
  }
  await db.transaction('rw', db.kv, async () => {
    const current = await savedForecast(farmId)
    if (current && current.place.lat === before.place.lat && current.place.lon === before.place.lon) await kvSet(key(farmId), { ...current, ...next })
  })
}
