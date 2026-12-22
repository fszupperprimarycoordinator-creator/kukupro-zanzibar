import { describe, expect, it } from 'vitest'
import { bird } from '../helpers'
import { againstTarget, dailyGain, feedConversion, feedUse, targetAt, weighings, type GrowthRecords } from '../../src/domain/growth'
import { addDays } from '../../src/domain/dates'
import type { EggLog, GrowthProfile, InventoryItem, StockMovement, WeightSample } from '../../src/domain/schemas'

const meta = { farm_id: 'f', created_at: '', updated_at: '', created_by: 'u', updated_by: 'u', version: 0 }
const D = '2026-01-01'
const d = (n: number) => addDays(D, n)
const w = (n: number, birds: number, averageG: number, x: Partial<WeightSample> = {}): WeightSample => ({ ...meta, id: crypto.randomUUID(), batch_id: 'b', sample_date: d(n), method: 'group', birds, total_g: birds * averageG, weights_g: [], scale: '', observer: '', notes: '', reverses_id: null, ...x })
const feed = (n: number, kg: number, x: Partial<StockMovement> = {}): StockMovement => ({ ...meta, id: crypto.randomUUID(), item_id: 'feed', kind: 'issue', quantity_milli: kg * 1000, event_date: d(n), entered_quantity: '', entered_unit: '', batch_id: 'b', log_id: null, sale_id: null, egg_log_id: null, expense_id: null, treatment_id: null, order_id: null, order_line_id: null, lot: '', expiry_date: null, notes: '', reverses_id: null, ...x })
const item = (id: string, category: InventoryItem['category']): InventoryItem => ({ ...meta, id, name: id, category, base_unit: 'kg', pack_name: '', pack_size_milli: null, reorder_level_milli: 0, active: true })
const egg = (n: number, total: number): EggLog => ({ ...meta, id: crypto.randomUUID(), batch_id: 'b', log_id: null, log_date: d(n), total, cracked: 0, dirty: 0, rejected: 0, reverses_id: null })
const tenDays = Array.from({ length: 10 }, (_, i) => feed(i, 20))
/** 100 birds, 1.0 kg → 2.0 kg in ten days on 200 kg of feed. */
const records = (x: Partial<GrowthRecords> = {}): GrowthRecords => ({ birds: [bird('placement', 100, d(-5))], stock: tenDays, items: [item('feed', 'feed'), item('grit', 'general')], eggs: [], weights: [w(0, 20, 1000), w(10, 20, 2000)], ...x })
const birds = (...more: GrowthRecords['birds']) => [bird('placement', 100, d(-5)), ...more]
const reason = (r: GrowthRecords) => { const f = feedConversion('b', r); return f.ok ? 'ok' : f.reason }

describe('weighings', () => {
  it('joins samples of one day, weighted by birds, and ignores corrected ones', () => {
    const wrong = w(0, 10, 9000)
    const all = weighings('b', [w(0, 10, 1000), w(0, 30, 2000), wrong, { ...wrong, id: 'r', reverses_id: wrong.id }, w(0, 5, 100, { batch_id: 'other' })])
    expect(all).toMatchObject([{ birds: 40, averageG: 1750, uniformity: null, cv: null }])
  })
  it('gives evenness only for ten or more birds weighed one by one', () => {
    const each = (g: number[]) => weighings('b', [w(0, g.length, 0, { method: 'individual', weights_g: g, total_g: g.reduce((a, x) => a + x, 0) })])[0]!
    expect(each([1000, 1000, 1000]).uniformity).toBeNull()
    const ten = each([1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 800, 1200])
    expect(ten.uniformity).toBe(80)
    expect(ten.cv).toBeCloseTo(9.43, 2) // sd = √(80000/9)
  })
  it('gives daily gain only when no birds joined in between', () => {
    const [a, b] = weighings('b', records().weights)
    expect(dailyGain('b', a!, b!, birds())).toBe(100)
    expect(dailyGain('b', a!, b!, birds(bird('death', 5, d(3))))).toBe(100)
    expect(dailyGain('b', a!, b!, birds(bird('transfer_in', 5, d(3))))).toBeNull()
  })
})

describe('feed conversion (test 13)', () => {
  it('divides feed by gain over exactly the weighed period', () => {
    // Feed before the first weighing, and on the second weighing day, is outside it.
    const r = feedConversion('b', records({ stock: [...tenDays, feed(-1, 500), feed(10, 500), feed(2, 99, { item_id: 'grit' }), feed(2, 99, { batch_id: 'other' })] }))
    expect(r).toMatchObject({ ok: true, days: 10, feedKg: 200, gainKg: 100, fcr: 2, adjusted: 2, estimated: false })
  })
  it('keeps the two methods for dead birds apart', () => {
    // 10 die on day 5 at 1.5 kg: live gain 90×2 − 100×1 = 80; adding 15 kg gives 95.
    const r = feedConversion('b', records({ birds: birds(bird('death', 6, d(5)), bird('cull', 4, d(5))) }))
    expect(r).toMatchObject({ ok: true, gainKg: 80, fcr: 2.5, estimated: false })
    expect(r.ok && r.adjusted).toBeCloseTo(200 / 95)
  })
  it('counts sold birds at the weight of their day, and marks the estimate', () => {
    const r = feedConversion('b', records({ birds: birds(bird('sale', 10, d(5))) }))
    expect(r).toMatchObject({ ok: true, gainKg: 95, estimated: true })
  })
  it('treats a count correction as a wrong starting count, and leaves out deaths on the last weighing day', () => {
    expect(feedConversion('b', records({ birds: birds(bird('adjust_out', 20, d(4)), bird('death', 5, d(10))) }))).toMatchObject({ ok: true, gainKg: 80 })
  })
  it('says why there is no figure instead of giving one', () => {
    expect(reason(records())).toBe('ok')
    expect(reason(records({ weights: [w(0, 20, 1000)] }))).toBe('one_weighing')
    expect(reason(records({ weights: [w(0, 20, 1000), w(0, 20, 2000)] }))).toBe('one_weighing')
    expect(reason(records({ birds: birds(bird('addition', 5, d(4))) }))).toBe('joined')
    expect(reason(records({ weights: [w(0, 9, 1000), w(10, 20, 2000)] }))).toBe('sample')
    expect(reason(records({ eggs: [egg(3, 10)] }))).toBe('laying')
    expect(reason(records({ weights: [w(0, 20, 2000), w(10, 20, 2000)] }))).toBe('no_gain')
    expect(reason(records({ birds: birds(bird('sale', 100, d(4))) }))).toBe('no_birds')
    expect(feedConversion('b', records({ stock: tenDays.slice(0, 7) }))).toMatchObject({ ok: false, reason: 'feed', values: { n: 3, days: 10 } })
  })
  it('a corrected feed entry counts as missing', () => {
    expect(reason(records({ stock: [...tenDays, { ...tenDays[4]!, id: 'r', reverses_id: tenDays[4]!.id }] }))).toBe('feed')
  })
  it('subtracts returned feed, and accepts a small flock weighed whole', () => {
    expect(feedConversion('b', records({ stock: [...tenDays, feed(3, 10, { kind: 'return' })] }))).toMatchObject({ feedKg: 190 })
    expect(reason(records({ birds: [bird('placement', 6, d(-5))], weights: [w(0, 6, 1000), w(10, 6, 2000)] }))).toBe('ok')
  })
})

describe('feed use and targets', () => {
  it('averages only over days that have the records', () => {
    const u = feedUse('b', records({ stock: [feed(0, 10), feed(1, 10)], eggs: [egg(1, 50), egg(2, 80)] }), d(0), d(5))
    expect(u).toEqual({ kg: 20, days: 2, perBirdDay: 100, perEgg: 200 })
    expect(feedUse('b', records({ stock: [] }), d(0), d(5))).toEqual({ kg: 0, days: 0, perBirdDay: null, perEgg: null })
  })
  it('draws a line between entered ages and nothing beyond them', () => {
    const p = { ...meta, points: [{ age_days: 20, low_g: 800, high_g: 1000 }, { age_days: 10, low_g: 200, high_g: 400 }] } as unknown as GrowthProfile
    expect(targetAt(p, 15)).toEqual({ low: 500, high: 700 })
    expect(targetAt(p, 20)).toEqual({ low: 800, high: 1000 })
    expect(targetAt(p, 9)).toBeNull()
    expect(targetAt(p, 21)).toBeNull()
    const [day] = weighings('b', [w(15, 20, 499)])
    expect(againstTarget({ hatch_date: D, arrival_date: null }, day!, p)).toMatchObject({ state: 'below' })
    expect(againstTarget({ hatch_date: null, arrival_date: D }, day!, p)).toBeNull()
  })
})
