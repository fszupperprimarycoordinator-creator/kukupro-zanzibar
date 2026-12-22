import { ageInDays, liveBirds, netBirds, netEggs } from './flock'
import { weighings } from './growth'
import type { Attention } from './attention'
import { GROUPS } from './schemas'
import type { Batch, BirdMovement, DailyLog, EggLog, House, SiteLayout, SiteObject, SiteObjectKind, WeightSample } from './schemas'

/** What the farm map and the 3D view show. Both draw exactly these facts. Lengths are whole centimetres from the middle of the plot. */
export const SIZES: Record<SiteObjectKind, readonly [width: number, depth: number]> = {
  house: [1600, 800], gate: [400, 40], feed_store: [500, 400], egg_point: [400, 300], water_tank: [220, 220], utility: [400, 300],
  isolation: [500, 400], footbath: [200, 120], waste: [500, 400], path: [200, 1500], tree: [300, 300],
}
export const PLOT = { min: 500, max: 100_000 }
export const OBJECT = { min: 30, max: 20_000 }
export const MAX_OBJECTS = 80
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(n)))
export type Plan = Pick<SiteLayout, 'width_cm' | 'depth_cm' | 'objects'>

/** Keeps the middle of every object on the plot, and every size within what the app can draw. */
export function tidy(p: Plan): Plan {
  const width_cm = clamp(p.width_cm, PLOT.min, PLOT.max), depth_cm = clamp(p.depth_cm, PLOT.min, PLOT.max)
  const [x, y] = [Math.floor(width_cm / 2), Math.floor(depth_cm / 2)]
  return { width_cm, depth_cm, objects: p.objects.map((o) => ({
    ...o, x_cm: clamp(o.x_cm, -x, x), y_cm: clamp(o.y_cm, -y, y), turn_deg: ((Math.round(o.turn_deg) % 360) + 360) % 360,
    width_cm: clamp(o.width_cm, OBJECT.min, OBJECT.max), depth_cm: clamp(o.depth_cm, OBJECT.min, OBJECT.max),
  })) }
}
/** A house drawn with its recorded floor area, twice as long as wide; otherwise with an ordinary size. */
export function houseSize(h: Pick<House, 'floor_area_m2'>): [number, number] {
  if (!h.floor_area_m2) return [...SIZES.house]
  const depth = Math.sqrt(h.floor_area_m2 / 2) * 100
  return [clamp(depth * 2, OBJECT.min, OBJECT.max), clamp(depth, OBJECT.min, OBJECT.max)]
}
/** An example arrangement to start from. It is not a picture of the real site, and the app says so. */
export function starterLayout(houses: readonly House[], areaM2: number | null, newId: () => string): Plan {
  const depth_cm = clamp(Math.sqrt((areaM2 || 4800) * 0.75) * 100, PLOT.min, PLOT.max), width_cm = clamp((depth_cm * 4) / 3, PLOT.min, PLOT.max)
  const at = (kind: SiteObjectKind, x: number, y: number, size: readonly [number, number] = SIZES[kind], turn_deg = 0, house_id: string | null = null): SiteObject => ({
    id: newId(), kind, house_id, name: '', x_cm: x * width_cm, y_cm: y * depth_cm, width_cm: Math.min(size[0], width_cm * 0.3), depth_cm: Math.min(size[1], depth_cm * 0.45), turn_deg,
  })
  const small = (kind: SiteObjectKind): [number, number] => [Math.min(SIZES[kind][0], width_cm * 0.1), Math.min(SIZES[kind][1], depth_cm * 0.1)]
  const list = houses.filter((h) => h.active).sort((a, b) => GROUPS.indexOf(a.production_group) - GROUPS.indexOf(b.production_group) || a.name.localeCompare(b.name))
  const cols = Math.max(1, Math.ceil(Math.sqrt(list.length))), rows = Math.max(1, Math.ceil(list.length / cols))
  const placed = list.map((h, i) => {
    const size = houseSize(h), fit = Math.min(1, (0.62 / cols) * 0.8 * width_cm / size[0], (0.56 / rows) * 0.7 * depth_cm / size[1])
    return at('house', -0.31 + (0.62 * ((i % cols) + 0.5)) / cols, -0.44 + (0.56 * (Math.floor(i / cols) + 0.5)) / rows, [size[0] * fit, size[1] * fit], 0, h.id)
  })
  return tidy({ width_cm, depth_cm, objects: [
    ...placed, at('gate', 0, 0.5, small('gate')), at('footbath', 0, 0.43, small('footbath')), at('path', 0, 0.27, [small('gate')[0] * 0.5, depth_cm * 0.26]),
    at('feed_store', 0.2, 0.27, small('feed_store')), at('egg_point', 0.36, 0.27, small('egg_point')), at('utility', -0.2, 0.27, small('utility')), at('water_tank', -0.33, 0.27, small('water_tank')),
    at('isolation', -0.42, -0.4, small('isolation')), at('waste', 0.42, -0.4, small('waste')),
    ...([[-0.45, 0.42], [0.45, 0.42], [-0.44, 0.02], [0.44, 0.02]] as const).map(([x, y]) => at('tree', x, y, small('tree'))),
  ] })
}
/** The saved plan. Two phones can each save a first one offline; the one the server took wins. */
export const currentLayout = (rows: readonly SiteLayout[]): SiteLayout | null =>
  [...rows].sort((a, b) => Number(b.version > 0) - Number(a.version > 0) || a.created_at.localeCompare(b.created_at))[0] ?? null
export const notPlaced = (p: Plan, houses: readonly House[]): House[] => houses.filter((h) => h.active && !p.objects.some((o) => o.house_id === h.id))

export interface FlockFacts {
  batch: Batch; birds: number; age: number | null
  /** null: nothing was recorded that day, which is not the same as no deaths. */
  deaths: number | null
  weight: { grams: number; date: string } | null
  eggs: { total: number; date: string } | null
}
export interface SiteData { batches: readonly Batch[]; birds: readonly BirdMovement[]; logs: readonly DailyLog[]; eggs: readonly EggLog[]; weights: readonly WeightSample[] }
/** What the records say about the flocks of a house on a day, using nothing recorded for a later day. */
export function houseFacts(houseId: string, d: SiteData, on: string, today: string): FlockFacts[] {
  return d.batches.filter((b) => b.house_id === houseId && b.arrival_date !== null && b.arrival_date <= on).flatMap((batch): FlockFacts[] => {
    const moves = d.birds.filter((m) => m.batch_id === batch.id)
    const birds = liveBirds(moves, on)
    if (birds <= 0 && !(on === today && batch.status === 'active')) return []
    const deaths = netBirds(moves, ['death'], on, on)
    const weighed = weighings(batch.id, d.weights).filter((w) => w.date <= on).at(-1)
    const laid = d.eggs.filter((e) => e.batch_id === batch.id && e.log_date <= on)
    const day = laid.reduce((last, e) => (e.log_date > last ? e.log_date : last), '')
    return [{
      batch, birds, age: ageInDays(batch, on), deaths: deaths !== 0 || d.logs.some((l) => l.batch_id === batch.id && l.log_date === on) ? deaths : null,
      weight: weighed ? { grams: weighed.averageG, date: weighed.date } : null, eggs: day ? { total: netEggs(laid, day, day).total, date: day } : null,
    }]
  })
}
/** First day with any bird recorded: the past before it is unknown and never shown. */
export const firstDay = (birds: readonly BirdMovement[], today: string): string | null => {
  const first = birds.reduce((a, m) => (m.event_date < a ? m.event_date : a), today)
  return first < today ? first : null
}

export type SiteState = 'none' | 'ok' | 'attention' | 'urgent'
/** The overview's warnings that belong to one thing on the map. */
export function alertsAt(o: Pick<SiteObject, 'kind' | 'house_id'>, alerts: readonly Attention[], batches: readonly Batch[], tasks: readonly { id: string; house_id: string | null }[]): Attention[] {
  if (o.kind === 'house') {
    const here = batches.filter((b) => b.house_id === o.house_id && b.status === 'active').map((b) => b.id)
    const work = tasks.filter((x) => x.house_id === o.house_id).map((x) => `/task/${x.id}`)
    return alerts.filter((a) => here.some((id) => a.id.includes(id)) || work.includes(a.link))
  }
  if (o.kind === 'feed_store') return alerts.filter((a) => a.link.startsWith('/stock/'))
  return []
}
export const stateOf = (alerts: readonly Attention[]): SiteState => (alerts.some((a) => a.severity === 'urgent') ? 'urgent' : alerts.some((a) => a.severity === 'attention') ? 'attention' : 'ok')
