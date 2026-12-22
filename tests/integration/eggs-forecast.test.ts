import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, log, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, openDb, useDatabase, type Actor } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { syncOnce } from '../../src/data/sync'
import { eggFeedConversion, eggWeighings, eggWeightOn } from '../../src/domain/eggs'
import { budgetMonthStart, compareBudget } from '../../src/domain/forecast'
import { computeBudget } from '../../src/domain/budget'
import { cashFlow } from '../../src/domain/finance'
import { addDays } from '../../src/domain/dates'
import { buildReport } from '../../src/reports/build'
import { translator } from '../../src/i18n'

const day = (n: number) => addDays(TODAY, n)
const eggs = (batchId: string, n: number, average: number, over: Partial<c.EggWeighingInput> = {}): c.EggWeighingInput => ({ id: newId(), batchId, date: day(n), eggs: 30, totalG: average * 30, scale: '', notes: '', ...over })

describe('egg weights', () => {
  let a: Actor, farmId: string, batchId: string
  beforeEach(async () => { newDevice(); ({ actor: a, farmId, batchId } = await farmWithBirds(newId(), 1000, day(-80))) })
  it('saves once, refuses unlikely weights, keeps corrections', async () => {
    const one = eggs(batchId, -1, 60)
    await c.recordEggWeight(a, one)
    await c.recordEggWeight(a, one)
    expect(await db.egg_weight_samples.count()).toBe(1)
    await expect(c.recordEggWeight(a, eggs(batchId, 0, 19))).rejects.toMatchObject({ code: 'egg_weight_unlikely' })
    await expect(c.recordEggWeight(a, eggs(batchId, 0, 121))).rejects.toMatchObject({ code: 'egg_weight_unlikely' })
    await expect(c.recordEggWeight(a, eggs(batchId, 1, 60))).rejects.toMatchObject({ code: 'future_date' })
    await expect(c.recordEggWeight(a, eggs(batchId, 0, 60, { eggs: 0 }))).rejects.toMatchObject({ code: 'no_eggs' })
    await c.reverseEggWeight(a, one.id, 'wrong flock')
    await expect(c.reverseEggWeight(a, one.id, 'again')).rejects.toMatchObject({ code: 'already_corrected' })
    expect(eggWeighings(batchId, (await loadFarm(farmId)).eggWeights)).toEqual([])
    const file = await exportBackup(farmId)
    newDevice()
    await importBackup(file)
    expect(await db.egg_weight_samples.count()).toBe(2)
  })
  it('a weight is used only near a sample, and rises evenly between samples', async () => {
    await c.recordEggWeight(a, eggs(batchId, -40, 50))
    await c.recordEggWeight(a, eggs(batchId, -20, 60))
    await c.recordEggWeight(a, eggs(batchId, -60, 100, { eggs: 5, totalG: 500 }))
    const all = eggWeighings(batchId, (await loadFarm(farmId)).eggWeights)
    expect([-55, -54, -40, -30, -20, -6, -5].map((n) => eggWeightOn(all, day(n)))).toEqual([null, 50, 50, 55, 60, 60, null])
  })
  it('feed per kilogram of eggs uses only complete days, and says what is missing', async () => {
    const feed = (await db.inventory_items.toArray()).find((i) => i.category === 'feed')!
    await c.recordStock(a, { itemId: feed.id, kind: 'opening', quantityMilli: 9_000_000, entered: '9000', unit: 'kg', date: day(-80), batchId: null, cost: null, supplier: '', paid: true, method: 'cash', lot: '', expiryDate: null, notes: '' })
    const ratio = async () => eggFeedConversion(batchId, await loadFarm(farmId), day(-30), TODAY)
    const round = (n: number, withEggs: boolean) => c.saveDailyLog(a, log(batchId, { date: day(n), feeds: [{ itemId: feed.id, quantityMilli: 110_000, entered: '110', unit: 'kg' }], eggs: withEggs ? { total: 800, cracked: 0, dirty: 0, rejected: 0 } : null }))
    for (let n = -6; n <= -1; n++) await round(n, true)
    expect(await ratio()).toEqual({ ok: false, reason: 'weight' })
    await c.recordEggWeight(a, eggs(batchId, -3, 62.5, { eggs: 30, totalG: 1875 }))
    expect(await ratio()).toEqual({ ok: false, reason: 'days' })
    await round(-8, false)
    await round(-7, true)
    // 800 eggs of 62.5 g are 50 kg a day; the day without eggs does not count.
    expect(await ratio()).toMatchObject({ ok: true, days: 7, feedKg: 770, eggKg: 350, ratio: 2.2 })
    const report = buildReport(await loadFarm(farmId), { id: 'feed', from: day(-30), to: TODAY }, translator('en')).sections.find((s) => s.title.startsWith('Feed per kg'))!
    expect(report.rows[0]!.slice(1, 5)).toEqual([7, 770, 350, 2.2])
  })
})

describe('budget against actual cash', () => {
  const START = -70 // two finished months (61 days) and a third under way
  let a: Actor, farmId: string, budgetId: string
  const spend = (n: number, amount: number, category: 'feed' | 'chicks' | 'labour' | 'equipment', treatment: 'operating' | 'capital' = 'operating', paid = true) => c.addExpense(a, { expense_date: day(n), category, description: '', supplier: '', amount_tzs: amount, batch_id: null, treatment }, paid, 'cash')
  const compare = async () => { const f = await loadFarm(farmId), b = f.budgets.find((x) => x.id === budgetId)!; return { r: compareBudget(b, f.budgetLines.filter((l) => l.budget_id === b.id && l.active), f, TODAY), f, b } }
  beforeEach(async () => {
    newDevice();
    ({ actor: a, farmId } = await farmWithBirds(newId(), 100, day(-60)))
    const b = (await db.budget_versions.toArray()).find((x) => x.active)!
    budgetId = b.id
    const assumptions = structuredClone(b.assumptions)
    assumptions.groups.broiler = { ...assumptions.groups.broiler, chick_price_tzs: 2000, bird_price_tzs: 9000, feed_phases: assumptions.groups.broiler.feed_phases.map((p) => ({ ...p, price_per_kg_tzs: 1000 })) }
    await c.saveBudget(a, b.id, { start_date: day(START), assumptions })
  })
  it('budget months cover the year without gaps and match the forecast', () => {
    const at = Array.from({ length: 13 }, (_, n) => budgetMonthStart('2026-01-01', n))
    expect([at[0], at[1], at[12]]).toEqual(['2026-01-01', '2026-02-01', '2027-01-01'])
    for (let d = 0; d < 365; d++) expect(at.findLastIndex((x) => x <= addDays('2026-01-01', d))).toBe(Math.min(11, Math.floor((d * 12) / 365)))
  })
  it('puts each payment in one place, and all of them add up to the cash flow', async () => {
    await spend(START - 5, 700, 'labour')
    await spend(START + 1, 5_000, 'equipment', 'capital')
    await spend(START + 2, 3_000, 'chicks')
    await spend(START + 3, 1_000, 'feed')
    await spend(START + 40, 400, 'chicks')
    await spend(START + 41, 60, 'labour')
    await spend(START + 42, 9_999, 'labour', 'operating', false)
    await spend(-1, 8, 'feed')
    await c.createSale(a, { id: newId(), buyerId: null, date: day(START + 35), dueDate: null, charges: 0, paid: 5_000, method: 'cash', reference: '', delivery: '', notes: '', lines: [{ product: 'manure', description: '', batchId: null, quantityMilli: 1000, unit: 'bag', eggsPerUnit: null, birds: 0, unitPrice: 5_000, discount: 0 }] })
    const { r, f, b } = await compare()
    expect(r.startUp.actual).toBe(8_700)
    expect(r.months.map((m) => m.state).slice(0, 4)).toEqual(['done', 'done', 'now', 'ahead'])
    expect(r.months[0]!.actual).toEqual({ in: 0, feed: 1_000, chicks: 0, other: 0, net: -1_000 })
    expect(r.months[1]!.actual).toEqual({ in: 5_000, feed: 0, chicks: 400, other: 60, net: 4_540 })
    expect(r.done).toMatchObject({ months: 2, actual: { net: 3_540 } })
    expect(r.months[2]!.actualTotal).toBe(cashFlow(f, day(-400), TODAY).net)
    expect(r.months[3]!.actualTotal).toBeNull()

    const plan = computeBudget(b.assumptions, f.budgetLines, b.start_date)
    expect(r.months.map((m) => m.planTotal)).toEqual(plan.months.map((m) => m.cumulative))
    r.months.forEach((m, i) => expect(m.plan.feed + m.plan.chicks + m.plan.other).toBe(plan.months[i]!.costs))
    expect(r.yearEnd.plan).toBe(plan.months[11]!.cumulative)
    expect(r.yearEnd.expected).toBe(-8_700 + 3_540 + r.months.slice(2).reduce((s, m) => s + m.plan.net, 0))
  })
  it('a deposit counts once, by what was ordered; a gap in the records is pointed out', async () => {
    const from = await c.saveSupplier(a, null, { name: 'Mill', supplies: ['feed'], phone: '', area: '', terms: '', source: '', checked_on: null, notes: '', active: true })
    const item = (await db.inventory_items.toArray()).find((i) => i.category === 'feed')!.id
    const line = { id: newId(), item_id: item, batch_id: null, quantity_milli: 10_000, unit: 'bag', unit_milli: 50_000, unit_price_tzs: 100 }
    const id = await c.saveOrder(a, newId(), { supplier_id: from, kind: 'stock', order_date: day(START + 35), expected_date: null, terms: '', notes: '', lines: [line] }, true)
    const money = { orderId: id, date: day(START + 36), method: 'cash' as const, reference: '' }
    await c.payDeposit(a, { ...money, amount: 600 })
    await c.receiveOrder(a, { id: newId(), orderId: id, date: day(START + 37), lines: [{ lineId: line.id, quantityMilli: 5_000, entered: '5', cost: 500, lot: '', expiryDate: null }], deliveryCharge: 0, paid: true, method: 'cash', dueDate: null, notes: '' })
    await c.recordRefund(a, { ...money, amount: 100 })
    const { r } = await compare()
    expect(r.months[1]!.actual).toEqual({ in: 0, feed: 500, chicks: 0, other: 0, net: -500 })
    expect(r.empty).toEqual([1])
  })
  it('the report shows the same figures in both languages, and only what is known at its end date', async () => {
    await spend(START + 3, 1_000, 'feed')
    for (const lang of ['en', 'sw'] as const) {
      const r = buildReport(await loadFarm(farmId), { id: 'forecast', from: day(-30), to: TODAY }, translator(lang))
      for (const s of r.sections) for (const row of s.rows) expect(row).toHaveLength(s.columns.length)
      expect(r.sections[1]!.rows.find((x) => x[0] === translator(lang)('fc.feed'))![2]).toBe(1_000)
      expect(r.sections[3]!.rows).toHaveLength(3)
      expect(r.from).toBe(day(START))
    }
    const early = buildReport(await loadFarm(farmId), { id: 'forecast', from: day(-90), to: day(START + 10) }, translator('en'))
    expect(early.sections[1]!.rows).toEqual([])
    const future = buildReport(await loadFarm(farmId), { id: 'forecast', from: day(-90), to: day(START - 10) }, translator('en'))
    expect(future.sections[3]!.rows).toEqual([])
  })
})

describe('egg weights on the server', () => {
  useFreshServer()
  it('a worker weighs eggs of their own house only, and older apps are not sent them', async () => {
    const s = await twoPhones()
    const other = await on(s.a, async () => {
      const b = await batchOf(s.farmId, 'layers')
      await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'W', role: 'worker', house_ids: [b.house_id], active: true })
      await syncOnce(s.remote)
      return (await batchOf(s.farmId, 'chotara')).id
    })
    newDevice()
    const remote = pgRemote(server, person(2)), w = { userId: person(2).sub, farmId: s.farmId }
    await syncOnce(remote)
    const mine = eggs(s.batchId, 0, 60)
    await c.recordEggWeight(w, mine)
    await syncOnce(remote)
    expect(await db.ops.toArray()).toEqual([])
    const row = (await db.egg_weight_samples.get(mine.id))!
    const push = async (r: typeof remote, change: object) => (await r.rpc<{ status: string; error: string | null }[]>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table: 'egg_weight_samples', type: 'insert', record: { ...row, id: newId(), ...change } }] }] }))[0]
    expect(await push(remote, { batch_id: other })).toMatchObject({ error: 'forbidden' })
    expect(await push(remote, { reverses_id: row.id })).toMatchObject({ error: 'forbidden' })
    expect(await push(s.remote, { total_g: 30 })).toMatchObject({ status: 'rejected' })
    expect(await push(s.remote, { reverses_id: row.id, eggs: 29 })).toMatchObject({ error: 'invalid_reversal' })
    const tables = async (p_schema: number) => (await s.remote.rpc<{ changes: { table: string }[] }>('pull_changes', { p_farm_id: s.farmId, p_since: 0, p_schema })).changes.map((x) => x.table)
    expect(await tables(5)).not.toContain('egg_weight_samples')
    expect(await tables(6)).toContain('egg_weight_samples')
  })
  it('a phone on 0.5 keeps its records and fetches everything again', async () => {
    const source = newDevice()
    const { farmId } = await farmWithBirds(newId())
    const name = `test-upgrade-${newId()}`
    const old = new Dexie(name)
    old.version(5).stores(Object.fromEntries(source.tables.filter((t) => !['egg_weight_samples', 'site_layouts', 'price_observations', 'weather_observations'].includes(t.name)).map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')])))
    for (const t of old.tables) await t.bulkPut(await source.table(t.name).toArray())
    await old.table('kv').put({ key: `cursor:${farmId}`, value: 9 })
    old.close()
    useDatabase(openDb(name))
    expect(await db.ops.count()).toBeGreaterThan(0)
    expect(await db.kv.get(`cursor:${farmId}`)).toBeUndefined()
  })
})
