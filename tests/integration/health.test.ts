import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, log, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { count, on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, openDb, useDatabase, type Actor } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { syncOnce } from '../../src/data/sync'
import { attentionItems } from '../../src/domain/attention'
import { heldEggs, restrictionOn } from '../../src/domain/health'
import { lotsOnHand, stockOnHand } from '../../src/domain/inventory'
import { addDays } from '../../src/domain/dates'
import { toMilli } from '../../src/domain/units'
import { buildReport } from '../../src/reports/build'
import { translator } from '../../src/i18n'

const day = (n: number) => addDays(TODAY, n)
const label: c.Withdrawal = { meat_rule: 'days', meat_days: 5, egg_rule: 'days', egg_days: 3, source: 'label', source_ref: 'Test label' }
const unknown: c.Withdrawal = { meat_rule: 'unknown', meat_days: null, egg_rule: 'unknown', egg_days: null, source: 'unknown', source_ref: '' }
const give = (a: Actor, batchId: string, first: number, last: number, w: c.Withdrawal = label, over: Partial<c.TreatmentInput> = {}) => c.recordTreatment(a, {
  batchId, category: 'medicine', product: 'Test product', purpose: '', startDate: day(first), lastDate: day(last), dose: '', givenBy: '', lot: '', expiryDate: null, reaction: '', used: null, planId: null, nextDue: null, ...w, ...over })
const sale = (lines: Partial<c.SaleLineInput>[], over: Partial<c.SaleInput> = {}): c.SaleInput => ({
  id: newId(), buyerId: null, date: TODAY, dueDate: null, charges: 0, paid: lines.length * 1000, method: 'cash', reference: '', delivery: '', notes: '', ...over,
  lines: lines.map((l) => ({ product: 'live_bird', description: '', batchId: null, quantityMilli: 1000, unit: 'x', eggsPerUnit: null, birds: 1, unitPrice: 1000, discount: 0, ...l })) })
const birds = (batchId: string, date = TODAY) => sale([{ batchId }], { date })
const eggs = (n: number, over: Partial<c.SaleInput> = {}) => sale([{ product: 'eggs', eggsPerUnit: n, birds: 0 }], over)
const collect = (a: Actor, batchId: string, date: number, total: number) => c.saveDailyLog(a, log(batchId, { date: day(date), eggs: { total, cracked: 0, dirty: 0, rejected: 0 } }))
const held = async (farmId: string, batchId: string) => heldEggs(batchId, await loadFarm(farmId)) / 1000
const alerts = async (farmId: string) => attentionItems(await loadFarm(farmId), TODAY).map((x) => x.kind)

describe('withdrawal periods (test 15)', () => {
  let a: Actor, farmId: string, batchId: string
  beforeEach(async () => { newDevice(); ({ actor: a, farmId, batchId } = await farmWithBirds(newId(), 1000, day(-30))) })

  it('blocks bird sales through the last waiting day and allows them the day after', async () => {
    await give(a, batchId, -8, -6)
    await expect(c.createSale(a, birds(batchId, day(-7)))).rejects.toMatchObject({ code: 'withdrawal_days' })
    await expect(c.createSale(a, birds(batchId, day(-1)))).rejects.toMatchObject({ code: 'withdrawal_days', values: { until: day(-1) } })
    expect(await db.sales.count()).toBe(0)
    await c.createSale(a, birds(batchId, TODAY))
    await c.createSale(a, birds(batchId, day(-9)))
    expect(await db.sales.count()).toBe(2)
  })
  it('an unknown period blocks until entered, and 0 days from a label allows sale', async () => {
    const id = await give(a, batchId, -20, -20, unknown)
    await expect(c.createSale(a, birds(batchId))).rejects.toMatchObject({ code: 'withdrawal_unknown' })
    expect(await alerts(farmId)).toContain('withdrawal_unknown')
    await expect(c.setWithdrawal(a, id, { ...label, source: 'unknown', source_ref: '' })).rejects.toMatchObject({ values: { detail: 'withdrawal_needs_source' } })
    await c.setWithdrawal(a, id, { ...label, meat_days: 0 })
    await c.createSale(a, birds(batchId))
    await expect(c.setWithdrawal(a, id, { ...label, meat_days: 0 })).rejects.toMatchObject({ code: 'already_corrected' })
  })
  it('"never" does not end, and the strictest of several treatments applies', async () => {
    await give(a, batchId, -20, -20, { ...label, meat_rule: 'never', meat_days: null })
    await give(a, batchId, -1, -1)
    await expect(c.createSale(a, birds(batchId))).rejects.toMatchObject({ code: 'withdrawal_never' })
  })
  it('follows birds moved to another flock, but not flocks they never touched', async () => {
    const other = await batchOf(farmId, 'kienyeji')
    const third = await batchOf(farmId, 'chotara')
    for (const b of [other, third]) await c.recordArrival(a, { batchId: b.id, date: day(-30), received: 10, hatchDate: null, chickCost: 0, transportCost: 0, paid: true, method: 'cash' })
    await give(a, batchId, -2, -2)
    await c.createSale(a, birds(other.id))
    await c.transferBirds(a, { from: batchId, to: other.id, quantity: 5, date: day(-1), notes: '' })
    await expect(c.createSale(a, birds(other.id))).rejects.toMatchObject({ code: 'withdrawal_days' })
    await c.transferBirds(a, { from: other.id, to: third.id, quantity: 1, date: TODAY, notes: '' })
    await expect(c.createSale(a, birds(third.id))).rejects.toMatchObject({ code: 'withdrawal_days' })
    await c.transferBirds(a, { from: third.id, to: batchId, quantity: 1, date: TODAY, notes: '' })
    expect(restrictionOn(batchId, 'meat', TODAY, await loadFarm(farmId))).not.toBeNull()
  })
  it('birds moved out before the treatment are not affected', async () => {
    const other = await batchOf(farmId, 'kienyeji')
    await c.recordArrival(a, { batchId: other.id, date: day(-30), received: 10, hatchDate: null, chickCost: 0, transportCost: 0, paid: true, method: 'cash' })
    await c.transferBirds(a, { from: batchId, to: other.id, quantity: 5, date: day(-5), notes: '' })
    await give(a, batchId, -2, -2)
    await c.createSale(a, birds(other.id))
  })
  it('eggs laid in the period stay blocked afterwards; eggs from before and after can be sold', async () => {
    await collect(a, batchId, -10, 100)
    await give(a, batchId, -8, -7)
    await collect(a, batchId, -6, 40)
    await collect(a, batchId, -4, 20)
    await collect(a, batchId, -3, 30)
    expect(await held(farmId, batchId)).toBe(60)
    await expect(c.createSale(a, eggs(131))).rejects.toMatchObject({ code: 'withdrawal_eggs', values: { available: '130', held: '60' } })
    await c.createSale(a, eggs(130))
    await expect(c.createSale(a, eggs(1))).rejects.toMatchObject({ code: 'withdrawal_eggs' })
    await expect(c.discardHeldEggs(a, { batchId, quantity: 61, date: TODAY, notes: '' })).rejects.toMatchObject({ code: 'not_that_many_held' })
    await c.discardHeldEggs(a, { batchId, quantity: 60, date: TODAY, notes: '' })
    expect(await held(farmId, batchId)).toBe(0)
    expect(await alerts(farmId)).not.toContain('held_eggs')
  })
  it('two egg lines in one sale cannot together exceed the safe eggs', async () => {
    await collect(a, batchId, -5, 10)
    await give(a, batchId, -1, -1)
    await collect(a, batchId, -1, 10)
    const line = { product: 'eggs' as const, eggsPerUnit: 6, birds: 0 }
    await expect(c.createSale(a, sale([line, line]))).rejects.toMatchObject({ code: 'withdrawal_eggs' })
  })
  it('a treatment entered after its eggs were sold is noticed and can be explained without changing stock', async () => {
    await collect(a, batchId, -2, 50)
    await c.createSale(a, eggs(50))
    await give(a, batchId, -3, -3)
    expect(await alerts(farmId)).toContain('held_eggs_gone')
    await c.explainMissingEggs(a, { batchId, quantity: 50, reason: 'sold before we knew; buyer told' })
    const d = await loadFarm(farmId)
    expect(await held(farmId, batchId)).toBe(0)
    expect(stockOnHand(d.stock)).toBe(0)
    // Today is the last waiting day, so eggs collected now are held as usual.
    await collect(a, batchId, 0, 10)
    expect(await held(farmId, batchId)).toBe(10)
  })
  it('policy "warn" needs a written reason, records it, and cancelling the sale puts held eggs back', async () => {
    await c.updateFarm(a, { withdrawal_policy: 'warn' })
    await collect(a, batchId, -5, 10)
    await give(a, batchId, -1, -1)
    await collect(a, batchId, -1, 20)
    await expect(c.createSale(a, birds(batchId))).rejects.toMatchObject({ code: 'withdrawal_reason' })
    const s = eggs(25, { withdrawalReason: 'for compost' })
    await c.createSale(a, s)
    expect((await db.sales.get(s.id))!.withdrawal_note).toBe('for compost')
    expect(await db.audit_events.where('farm_id').equals(farmId).filter((x) => x.action === 'sale_in_withdrawal').count()).toBe(1)
    expect(await held(farmId, batchId)).toBe(5)
    await c.voidSale(a, s.id, 'returned')
    expect(await held(farmId, batchId)).toBe(20)
    const plain = eggs(5, { withdrawalReason: 'not needed' })
    await c.createSale(a, plain)
    expect((await db.sales.get(plain.id))!.withdrawal_note).toBe('')
  })
  it('manure and closed periods are unaffected; cancelling a wrong treatment needs a reason and lifts the block', async () => {
    const id = await give(a, batchId, -1, -1)
    await c.createSale(a, sale([{ product: 'manure', birds: 0 }]))
    await expect(c.voidTreatment(a, id, ' ')).rejects.toMatchObject({ code: 'reason_required' })
    await c.voidTreatment(a, id, 'wrong flock')
    await c.createSale(a, birds(batchId))
  })
})

describe('health records', () => {
  let a: Actor, farmId: string, batchId: string
  beforeEach(async () => { newDevice(); ({ actor: a, farmId, batchId } = await farmWithBirds(newId(), 1000, day(-30))) })
  const plan = { kind: 'vaccine' as const, title: 'V', due_date: day(-1), protocol_ref: 'Vet, 1 Dec', responsible: '', notes: '' }

  it('a course uses stock once, completes the calendar entry and plans the next; cancelling undoes all three', async () => {
    const item = await c.saveItem(a, null, { name: 'V', category: 'vaccine', base_unit: 'dose', pack_name: '', pack_size_milli: null, reorder_level_milli: 0, active: true })
    await c.recordStock(a, { itemId: item, kind: 'purchase', quantityMilli: toMilli(1000), entered: '1000', unit: 'dose', date: day(-5), batchId: null, cost: null, supplier: '', paid: false, method: 'cash', lot: 'L1', expiryDate: day(10), notes: '' })
    await c.savePlan(a, null, { ...plan, batch_id: batchId })
    const p = (await db.vaccination_events.toArray())[0]!
    expect(await alerts(farmId)).toEqual(expect.arrayContaining(['health_late', 'expiring']))
    await expect(c.finishCheck(a, p.id, TODAY, null)).rejects.toMatchObject({ code: 'record_treatment' })
    const id = await give(a, batchId, 0, 0, label, { category: 'vaccine', planId: p.id, nextDue: day(30), lot: 'L1', expiryDate: day(10), used: { itemId: item, quantityMilli: toMilli(900), entered: '900' } })
    const moves = () => db.inventory_movements.where('item_id').equals(item).toArray()
    expect(lotsOnHand(await moves())).toEqual([{ lot: 'L1', expiry: day(10), milli: 100_000 }])
    expect((await db.vaccination_events.toArray()).map((x) => [x.status, x.due_date]).sort()).toEqual([['done', day(-1)], ['planned', day(30)]])
    const issue = (await moves()).find((m) => m.treatment_id === id)!
    await expect(c.reverseStock(a, issue.id, 'x')).rejects.toMatchObject({ code: 'void_the_treatment' })
    await c.voidTreatment(a, id, 'wrong')
    expect(stockOnHand(await moves())).toBe(1_000_000)
    expect((await db.vaccination_events.get(p.id))!.status).toBe('planned')
  })
  it('calendar entries for products need a named programme; diagnosis needs a named professional', async () => {
    await expect(c.savePlan(a, null, { ...plan, batch_id: batchId, protocol_ref: '' })).rejects.toMatchObject({ values: { detail: 'protocol_needed' } })
    const e = { batch_id: batchId, event_date: TODAY, kind: 'signs' as const, severity: 'severe' as const, symptoms: ['weak' as const], affected_birds: 3, isolated: true, notes: '', professional: '', credentials: '', diagnosis: '', plan: '' }
    await expect(c.recordHealthEvent(a, { ...e, diagnosis: 'guess' })).rejects.toMatchObject({ values: { detail: 'professional_needed' } })
    await c.recordHealthEvent(a, e)
    expect(await alerts(farmId)).toContain('severe_signs')
    await c.recordHealthEvent(a, { ...e, kind: 'professional', professional: 'Dr T', diagnosis: 'D' })
    expect(await alerts(farmId)).not.toContain('severe_signs')
  })
  it('the register lists treatments, calendar and findings in the period', async () => {
    await give(a, batchId, -2, -2)
    const r = buildReport(await loadFarm(farmId), { id: 'health', from: day(-5), to: TODAY }, translator('en'))
    expect(r.sections.map((s) => s.rows.length)).toEqual([1, 0, 0])
    expect(r.sections[0]!.rows[0]).toEqual(expect.arrayContaining(['Test product', 'Product label: Test label']))
  })
})

describe('health records across phones', () => {
  useFreshServer()
  it('a sale made offline on a phone that had not heard of the treatment is kept and flagged', async () => {
    const s = await twoPhones()
    await on(s.b, () => c.createSale(s.actor, birds(s.batchId)))
    await on(s.a, async () => { await give(s.actor, s.batchId, 0, 0); await syncOnce(s.remote) })
    await on(s.b, () => syncOnce(s.remote))
    await on(s.a, async () => {
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
      expect(await alerts(s.farmId)).toContain('sold_withdrawal')
      await expect(c.createSale(s.actor, birds(s.batchId))).rejects.toMatchObject({ code: 'withdrawal_days' })
    })
    await on(s.b, () => expect(c.createSale(s.actor, birds(s.batchId))).rejects.toMatchObject({ code: 'withdrawal_days' }))
  })

  async function member(role: 'vet' | 'worker') {
    const s = await twoPhones()
    const layers = await on(s.a, async () => {
      const b = await batchOf(s.farmId, 'layers')
      await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'M', role, house_ids: role === 'worker' ? [b.house_id] : [], active: true })
      await give(s.actor, s.batchId, 0, 0, unknown)
      await syncOnce(s.remote)
      return b
    })
    const m = person(2)
    const remote = pgRemote(server, m)
    newDevice()
    await syncOnce(remote)
    return { ...s, layers, m: { userId: m.sub, farmId: s.farmId }, remote2: remote }
  }
  const signs = (batch_id: string) => ({ batch_id, event_date: TODAY, kind: 'signs' as const, severity: 'mild' as const, symptoms: ['weak' as const], affected_birds: null, isolated: false, notes: '', professional: '', credentials: '', diagnosis: '', plan: '' })

  it('vet: records findings, treatments and waiting times, but cannot cancel a treatment or sell', async () => {
    const { m, remote2, batchId } = await member('vet')
    const t = (await db.treatment_records.toArray())[0]!
    await c.recordHealthEvent(m, { ...signs(batchId), kind: 'professional', professional: 'Dr T', diagnosis: 'D' })
    await c.setWithdrawal(m, t.id, { ...label, source: 'vet', source_ref: 'Dr T' })
    await give(m, batchId, 0, 0)
    await c.savePlan(m, null, { batch_id: batchId, kind: 'check', title: 'Visit', due_date: TODAY, protocol_ref: '', responsible: '', notes: '' })
    await syncOnce(remote2)
    expect(await db.ops.toArray()).toEqual([])
    await c.voidTreatment(m, t.id, 'x')
    await syncOnce(remote2)
    expect((await db.ops.toArray()).map((o) => o.error)).toEqual(['forbidden'])
    expect(await count('treatment_records', "status = 'void'")).toBe(0)
  })
  it('worker: reports signs in own house; the server refuses treatments and diagnoses', async () => {
    const { m, remote2, batchId } = await member('worker')
    expect(await db.treatment_records.count()).toBe(1)
    await c.recordHealthEvent(m, signs(batchId))
    await syncOnce(remote2)
    expect(await db.ops.count()).toBe(0)
    await give(m, batchId, 0, 0)
    await c.recordHealthEvent(m, { ...signs(batchId), kind: 'professional', professional: 'Me', diagnosis: 'D' })
    await syncOnce(remote2)
    expect((await db.ops.toArray()).map((o) => o.error)).toEqual(['forbidden', 'forbidden'])
  })
  it('the server refuses to shorten a period or rewrite what was given', async () => {
    const s = await twoPhones()
    await on(s.a, async () => {
      const id = await give(s.actor, s.batchId, 0, 0)
      await syncOnce(s.remote)
      const row = (await db.treatment_records.get(id))!
      for (const change of [{ meat_days: 0 }, { product: 'Other' }, { last_date: day(-1), start_date: day(-1) }]) {
        const [r] = await s.remote.rpc<{ status: string; error: string }[]>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table: 'treatment_records', type: 'update', record: { ...row, ...change }, base_version: row.version }] }] })
        expect(r).toMatchObject({ status: 'rejected', error: 'treatment_is_final' })
      }
    })
  })
  it('records from an app that has not been updated are accepted', async () => {
    const s = await twoPhones()
    await on(s.a, async () => {
      await c.createSale(s.actor, birds(s.batchId))
      const op = (await db.ops.toArray())[0]!
      for (const m of op.mutations) for (const k of ['withdrawal_note', 'treatment_id', 'withdrawal_policy']) delete (m.record as unknown as Record<string, unknown>)[k]
      await db.ops.update(op.seq!, { mutations: op.mutations })
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
      expect(await count('sales', "withdrawal_note = ''")).toBe(1)
      await give(s.actor, s.batchId, 0, 0)
      await syncOnce(s.remote)
      type Page = { changes: { table: string }[] }
      const tables = async (extra: object) => new Set((await s.remote.rpc<Page>('pull_changes', { p_farm_id: s.farmId, p_since: 0, ...extra })).changes.map((x) => x.table))
      expect(await tables({})).toContain('sales')
      expect(await tables({})).not.toContain('treatment_records')
      expect(await tables({ p_schema: 2 })).toContain('treatment_records')
    })
  })
})

describe('upgrading from the first published version', () => {
  it('keeps records and unsent changes, and defaults to blocking', async () => {
    const name = `test-upgrade-${newId()}`
    const source = newDevice()
    const { farmId, batchId, actor } = await farmWithBirds(newId())
    await collect(actor, batchId, 0, 10)
    await c.createSale(actor, eggs(5))
    // A database exactly as version 1 left it: no new tables, no new fields.
    const old = new Dexie(name)
    old.version(1).stores(Object.fromEntries(source.tables.filter((t) => !['treatment_records', 'health_events', 'vaccination_events', 'egg_weight_samples', 'site_layouts', 'price_observations', 'weather_observations'].includes(t.name)).map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')])))
    for (const t of old.tables) await t.bulkPut((await source.table(t.name).toArray()).map(({ withdrawal_policy: _p, withdrawal_note: _n, treatment_id: _t, ...r }) => r))
    await old.table('kv').put({ key: `cursor:${farmId}`, value: 99 })
    const before = await old.table('inventory_movements').count()
    old.close()
    useDatabase(openDb(name))
    expect((await db.farms.get(farmId))!.withdrawal_policy).toBe('block')
    expect(await db.inventory_movements.count()).toBe(before)
    expect((await db.sales.toArray())[0]!.withdrawal_note).toBe('')
    expect(await db.ops.count()).toBeGreaterThan(0)
    expect(await db.kv.get(`cursor:${farmId}`)).toBeUndefined()
    await give(actor, batchId, 0, 0)
    await expect(c.createSale(actor, birds(batchId))).rejects.toMatchObject({ code: 'withdrawal_days' })
  })
  it('restores a backup made before health records existed, and one made after', async () => {
    newDevice()
    const { farmId, batchId, actor } = await farmWithBirds(newId())
    await give(actor, batchId, 0, 0)
    const text = await exportBackup(farmId)
    newDevice()
    await importBackup(text)
    expect(await db.treatment_records.count()).toBe(1)
    const old = JSON.parse(text)
    for (const t of ['treatment_records', 'health_events', 'vaccination_events']) delete old.tables[t]
    old.ops = []
    for (const f of old.tables.farms) delete f.withdrawal_policy
    for (const m of old.tables.inventory_movements) delete m.treatment_id
    newDevice()
    await importBackup(JSON.stringify(old))
    expect((await db.farms.get(farmId))!.withdrawal_policy).toBe('block')
  })
})
