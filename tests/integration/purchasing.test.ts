import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { count, on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, openDb, useDatabase, type Actor } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { syncOnce } from '../../src/data/sync'
import { attentionItems } from '../../src/domain/attention'
import { cashFlow } from '../../src/domain/finance'
import { averageUnitCost, stockOnHand } from '../../src/domain/inventory'
import { accounts, onOrder, orderProgress, orderState, shareCharge, splitPayment, type Bill } from '../../src/domain/purchasing'
import { addDays } from '../../src/domain/dates'
import { buildReport, orderText } from '../../src/reports/build'
import { translator } from '../../src/i18n'

const day = (n: number) => addDays(TODAY, n)
const supplier = (name = 'Mill', over: object = {}) => ({ name, supplies: ['feed' as const], phone: '', area: '', terms: '', source: '', checked_on: null, notes: '', active: true, ...over })
const feeds = async () => (await db.inventory_items.toArray()).filter((i) => i.category === 'feed')
const line = (item_id: string, bags: number, price: number | null = 60_000) => ({ id: newId(), item_id, batch_id: null, quantity_milli: bags * 1000, unit: 'bag', unit_milli: 50_000, unit_price_tzs: price })
const order = (supplier_id: string, lines: c.OrderInput['lines'], over: Partial<c.OrderInput> = {}): c.OrderInput => ({ supplier_id, kind: 'stock', order_date: day(-10), expected_date: null, terms: '', notes: '', lines, ...over })
const got = (lineId: string, bags: number, cost: number | null) => ({ lineId, quantityMilli: bags * 1000, entered: String(bags), cost, lot: '', expiryDate: null })
const delivery = (orderId: string, lines: c.DeliveryInput['lines'], over: Partial<c.DeliveryInput> = {}): c.DeliveryInput => ({ id: newId(), orderId, date: TODAY, lines, deliveryCharge: 0, paid: false, method: 'cash', dueDate: null, notes: '', ...over })
const state = async (farmId: string, id: string) => orderState((await db.purchase_orders.get(id))!, await loadFarm(farmId))
const owed = async (farmId: string, id: string | null) => accounts(await loadFarm(farmId), TODAY).find((a) => a.supplierId === id)?.owed ?? 0
const pay = { date: TODAY, method: 'cash' as const, reference: '' }

describe('splitting money', () => {
  it('a delivery charge is shared by cost and always adds up', () => {
    expect(shareCharge([100, 300], 40)).toEqual([110, 330])
    for (const [costs, charge] of [[[1, 1, 1], 100], [[7, 11, 13], 10], [[5, 0], 3]] as const) expect(shareCharge(costs, charge).reduce((a, b) => a + b, 0)).toBe(costs.reduce((a: number, b) => a + b, 0) + charge)
  })
  it('a payment goes to the earliest due bill first', () => {
    const bill = (id: string, balance: number, bought: string, due: string | null) => ({ expense: { id, expense_date: bought, due_date: due, created_at: '' }, paid: 0, balance }) as unknown as Bill
    expect(splitPayment([bill('late', 50, '2026-01-01', '2026-03-01'), bill('none', 50, '2026-02-01', null), bill('paid', 0, '2025-01-01', null)], 70)).toEqual([{ expenseId: 'none', amount: 50 }, { expenseId: 'late', amount: 20 }])
  })
})

describe('orders and deliveries', () => {
  let a: Actor, farmId: string, from: string, item: string, other: string
  beforeEach(async () => { newDevice(); ({ actor: a, farmId } = await farmWithBirds(newId(), 100, day(-30))); from = await c.saveSupplier(a, null, supplier()); [item, other] = (await feeds()).map((i) => i.id) as [string, string] })
  const place = async (lines: c.OrderInput['lines'], over: Partial<c.OrderInput> = {}, ordered = true) => c.saveOrder(a, newId(), order(from, lines, over), ordered)

  it('an order changes no stock, cost or cash; deliveries do, once', async () => {
    const l = line(item, 10)
    const id = await place([l])
    expect(await state(farmId, id)).toBe('waiting')
    expect([await db.inventory_movements.count(), await db.expenses.count()]).toEqual([0, 0])
    expect(onOrder(item, (await loadFarm(farmId)).orders, await loadFarm(farmId))).toBe(500_000)
    const d = delivery(id, [got(l.id, 4, 240_000)])
    await c.receiveOrder(a, d)
    await c.receiveOrder(a, d)
    const farm = await loadFarm(farmId)
    expect(stockOnHand(farm.stock)).toBe(200_000)
    expect(await state(farmId, id)).toBe('part')
    expect(await owed(farmId, from)).toBe(240_000)
    expect(cashFlow(farm, day(-30), TODAY)).toMatchObject({ net: 0, payables: 240_000 })
    await expect(c.receiveOrder(a, delivery(id, [got(l.id, 7, 1)]))).rejects.toMatchObject({ code: 'more_than_ordered', values: { left: '6 bag' } })
    await c.receiveOrder(a, delivery(id, [got(l.id, 6, 360_000)], { paid: true }))
    expect(await state(farmId, id)).toBe('received')
    expect(await owed(farmId, from)).toBe(240_000)
    expect(cashFlow(await loadFarm(farmId), day(-30), TODAY)).toMatchObject({ paidOperating: 600_000 - 240_000 })
  })
  it('shares a delivery charge into the cost of the feed, and refuses it when a cost is unknown', async () => {
    const [x, y] = [line(item, 1), line(other, 3)]
    const id = await place([x, y])
    await expect(c.receiveOrder(a, delivery(id, [got(x.id, 1, 60_000), got(y.id, 3, null)], { deliveryCharge: 1000 }))).rejects.toMatchObject({ code: 'charge_needs_cost' })
    await expect(c.receiveOrder(a, delivery(id, [got(x.id, 0, null)]))).rejects.toMatchObject({ code: 'nothing_received' })
    await expect(c.receiveOrder(a, delivery(id, [got(x.id, 1, 1)], { date: day(-11) }))).rejects.toMatchObject({ code: 'before_order' })
    expect(await db.expenses.count()).toBe(0)
    await c.receiveOrder(a, delivery(id, [got(x.id, 1, 60_000), got(y.id, 3, 180_000)], { deliveryCharge: 20_000 }))
    const f = await loadFarm(farmId)
    expect(averageUnitCost(f.stock.filter((m) => m.item_id === item), new Map(f.expenses.map((e) => [e.id, e])))).toBe(1300)
    expect(await owed(farmId, from)).toBe(260_000)
  })
  it('correcting a delivery undoes stock, cost and payment, and the goods are expected again', async () => {
    const l = line(item, 10)
    const id = await place([l])
    const d = delivery(id, [got(l.id, 10, 600_000)], { paid: true })
    await c.receiveOrder(a, d)
    await c.reverseStock(a, d.id, 'counted wrongly')
    const f = await loadFarm(farmId)
    expect([await state(farmId, id), stockOnHand(f.stock), await owed(farmId, from), cashFlow(f, day(-30), TODAY).net]).toEqual(['waiting', 0, 0, 0])
    expect(orderProgress(f.orders[0]!, f)[0]!.outstanding).toBe(500_000)
  })
  it('drafts can change; an order cannot, but its remainder can be closed', async () => {
    const l = line(item, 10)
    const id = await place([l], {}, false)
    await expect(c.receiveOrder(a, delivery(id, [got(l.id, 1, 1)]))).rejects.toMatchObject({ code: 'order_is_final' })
    await c.saveOrder(a, id, order(from, [{ ...l, quantity_milli: 5000 }]), true)
    await expect(c.saveOrder(a, id, order(from, [l]), true)).rejects.toMatchObject({ code: 'order_is_final' })
    await c.moveDelivery(a, id, day(3))
    await expect(c.moveDelivery(a, id, day(-11))).rejects.toMatchObject({ values: { detail: 'expected_before_order' } })
    await c.receiveOrder(a, delivery(id, [got(l.id, 2, null)]))
    await expect(c.endOrder(a, id, ' ')).rejects.toMatchObject({ code: 'reason_required' })
    await c.endOrder(a, id, 'out of stock')
    expect(await state(farmId, id)).toBe('closed')
    const empty = await place([line(item, 1)])
    await c.endOrder(a, empty, 'too dear')
    expect(await state(farmId, empty)).toBe('cancelled')
    await expect(place([line(item, 1), line(item, 2)])).rejects.toMatchObject({ values: { detail: 'order_same_item' } })
    await expect(place([])).rejects.toMatchObject({ code: 'order_lines' })
  })
  it('chicks: the arrival fills the order, a shortfall settles it, and the cost is owed once', async () => {
    const b = await batchOf(farmId, 'broiler')
    const chicks = { id: newId(), item_id: null, batch_id: b.id, quantity_milli: 1_000_000, unit: 'bird', unit_milli: 1000, unit_price_tzs: 2000 }
    const id = await place([chicks], { kind: 'chicks' })
    await expect(place([{ ...chicks, id: newId() }], { kind: 'chicks' })).rejects.toMatchObject({ code: 'already_ordered' })
    const arrival = { batchId: b.id, date: TODAY, received: 980, hatchDate: null, transportCost: 0, paid: false, method: 'cash' as const }
    await c.recordArrival(a, { ...arrival, chickCost: 1_960_000, dueDate: day(7) })
    expect(await state(farmId, id)).toBe('received')
    expect(orderProgress((await db.purchase_orders.get(id))!, await loadFarm(farmId))[0]).toMatchObject({ received: 980_000, outstanding: 0 })
    expect((await db.flock_batches.get(b.id))!.supplier).toBe('Mill')
    expect(await owed(farmId, from)).toBe(1_960_000)
    await expect(c.recordChickCost(a, { orderId: id, batchId: b.id, amount: 5, dueDate: null })).rejects.toMatchObject({ code: 'cost_recorded' })
    await expect(place([{ ...chicks, id: newId() }], { kind: 'chicks' })).rejects.toMatchObject({ code: 'already_arrived' })
  })
  it('one payment clears the oldest purchases; a wrong payment can be undone', async () => {
    const l = line(item, 10)
    const id = await place([l])
    await c.receiveOrder(a, delivery(id, [got(l.id, 5, 300_000)], { date: day(-5), dueDate: day(-1) }))
    await c.receiveOrder(a, delivery(id, [got(l.id, 5, 300_000)], { date: day(-4), dueDate: day(9) }))
    expect(accounts(await loadFarm(farmId), TODAY)[0]).toMatchObject({ owed: 600_000, overdue: 300_000, oldestDue: day(-1) })
    expect(attentionItems(await loadFarm(farmId), TODAY).filter((x) => x.kind === 'bill_overdue')).toMatchObject([{ subject: 'Mill', values: { amount: 300_000 } }])
    await expect(c.paySupplier(a, { supplierId: from, amount: 600_001, ...pay })).rejects.toMatchObject({ code: 'payment_too_big' })
    await c.paySupplier(a, { supplierId: from, amount: 400_000, ...pay })
    expect(accounts(await loadFarm(farmId), TODAY)[0]).toMatchObject({ owed: 200_000, overdue: 0 })
    const first = (await db.payments.toArray()).find((p) => p.amount_tzs === 300_000)!
    await c.reversePayment(a, first.id, 'typed twice')
    await expect(c.reversePayment(a, first.id, 'again')).rejects.toMatchObject({ code: 'already_corrected' })
    expect(await owed(farmId, from)).toBe(500_000)
    expect(cashFlow(await loadFarm(farmId), day(-30), TODAY)).toMatchObject({ net: -100_000, payables: 500_000 })
  })
  it('accounts together equal what Finance says is owed, and older entries match by name', async () => {
    const cost = (name: string, amount: number, supplier_id: string | null = null) => c.addExpense(a, { expense_date: day(-2), category: 'repairs', description: '', supplier: name, supplier_id, amount_tzs: amount, batch_id: null, treatment: 'operating' }, false, 'cash')
    await cost(' mill ', 100); await cost('Somebody', 30); await cost('', 7); await cost('Mill', 1, from)
    expect(await owed(farmId, from)).toBe(101)
    expect(await owed(farmId, null)).toBe(37)
    const f = await loadFarm(farmId)
    expect(accounts(f, TODAY).reduce((s, x) => s + x.owed, 0)).toBe(cashFlow(f, day(-30), TODAY).payables)
    await expect(c.saveSupplier(a, null, supplier(' MILL'))).rejects.toMatchObject({ code: 'supplier_exists' })
  })
  it('a late order is flagged; the text for the supplier marks missing prices and says nothing private', async () => {
    const id = await place([line(item, 10), line(other, 2, null)], { expected_date: day(-1), notes: 'Before noon' })
    const f = await loadFarm(farmId)
    expect(attentionItems(f, TODAY).filter((x) => x.kind === 'order_late')).toHaveLength(1)
    const o = (await db.purchase_orders.get(id))!
    const text = orderText(o, { ...f.suppliers[0]!, notes: 'slow payer talk', source: 'cousin' }, f, translator('en'), 'en')
    expect(text).toContain('10 bag (50 kg)')
    expect(text).toContain('600,000')
    expect(text).toContain('confirm the missing prices')
    expect(text).toContain('Before noon')
    expect(text).not.toMatch(/slow payer|cousin/)
  })
  it('the report agrees with the accounts as at its end date, and a backup restores everything', async () => {
    const l = line(item, 10)
    const id = await place([l])
    await c.receiveOrder(a, delivery(id, [got(l.id, 5, 300_000)], { date: day(-5) }))
    await c.paySupplier(a, { supplierId: from, amount: 100_000, ...pay })
    const report = async (to: string) => buildReport(await loadFarm(farmId), { id: 'purchases', from: day(-10), to }, translator('en')).sections
    expect((await report(TODAY))[0]!.rows).toEqual([['Mill', 200_000, 0, null, 0]])
    expect((await report(day(-1)))[0]!.rows).toEqual([['Mill', 300_000, 0, null, 0]])
    expect((await report(TODAY))[2]!.rows[0]).toContain('Partly received')
    const file = await exportBackup(farmId)
    newDevice()
    await importBackup(file)
    expect(await owed(farmId, from)).toBe(200_000)
    expect(await state(farmId, id)).toBe('part')
  })
})

describe('orders across phones and roles', () => {
  useFreshServer()
  type Push = { status: string; error: string | null }[]
  const setUp = async (s: Awaited<ReturnType<typeof twoPhones>>) => on(s.a, async () => {
    const from = await c.saveSupplier(s.actor, null, supplier())
    const l = line((await feeds())[0]!.id, 10)
    const id = await c.saveOrder(s.actor, newId(), order(from, [l]), true)
    await syncOnce(s.remote)
    expect(await db.ops.count()).toBe(0)
    return { from, l, id }
  })
  it('the same delivery recorded on two offline phones is kept and flagged', async () => {
    const s = await twoPhones()
    const { l, id } = await setUp(s)
    await on(s.b, async () => { await syncOnce(s.remote); await c.receiveOrder(s.actor, delivery(id, [got(l.id, 10, 600_000)])) })
    await on(s.a, async () => { await c.receiveOrder(s.actor, delivery(id, [got(l.id, 10, 600_000)])); await syncOnce(s.remote) })
    await on(s.b, async () => {
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
      const flagged = async () => attentionItems(await loadFarm(s.farmId), TODAY).filter((x) => x.kind === 'order_mismatch').length
      expect(await flagged()).toBe(1)
      await c.reverseStock(s.actor, (await db.inventory_movements.toArray())[0]!.id, 'twice')
      expect(await flagged()).toBe(0)
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
    })
  })
  it('the server protects what was ordered, and links a correction from an older app', async () => {
    const s = await twoPhones()
    const { l, id } = await setUp(s)
    await on(s.a, async () => {
      const row = (await db.purchase_orders.get(id))!
      const push = async (table: string, type: string, record: object, base_version?: number) => (await s.remote.rpc<Push>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table, type, record, base_version }] }] }))[0]
      for (const change of [{ status: 'draft' }, { lines: [{ ...l, quantity_milli: 1 }] }, { order_date: day(-1) }]) expect(await push('purchase_orders', 'update', { ...row, ...change }, row.version)).toMatchObject({ error: 'order_is_final' })
      for (const bad of [{ ...l, item_id: newId() }, { ...l, batch_id: s.batchId }, { ...l, quantity_milli: 0 }, { ...l, unit_price_tzs: -1 }]) expect(await push('purchase_orders', 'insert', { ...row, id: newId(), lines: [bad] })).toMatchObject({ error: 'invalid_order_line' })
      expect(await push('purchase_orders', 'insert', { ...row, id: newId(), supplier_id: newId() })).toMatchObject({ status: 'rejected' })

      const d = delivery(id, [got(l.id, 4, 240_000)])
      await c.receiveOrder(s.actor, d)
      await c.reverseStock(s.actor, d.id, 'x')
      for (const op of await db.ops.toArray()) if (op.mutations.some((m) => (m.record as { reverses_id?: string }).reverses_id)) {
        for (const m of op.mutations) for (const k of ['order_id', 'order_line_id', 'supplier_id', 'due_date']) delete (m.record as unknown as Record<string, unknown>)[k]
        await db.ops.update(op.seq!, { mutations: op.mutations })
      }
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
      expect(await count('inventory_movements', `order_id = '${id}'`)).toBe(2)
      expect(await count('expenses', 'supplier_id is not null')).toBe(2)
      expect(orderProgress(row, await loadFarm(s.farmId))[0]!.received).toBe(0)
      const tables = async (p_schema: number) => (await s.remote.rpc<{ changes: { table: string }[] }>('pull_changes', { p_farm_id: s.farmId, p_since: 0, p_schema })).changes.map((x) => x.table)
      expect(await tables(3)).not.toContain('suppliers')
      expect(await tables(4)).toContain('purchase_orders')
    })
  })
  const member = async (role: 'manager' | 'worker' | 'vet') => {
    const s = await twoPhones()
    const { from, l, id } = await setUp(s)
    const chicks = await on(s.a, async () => {
      const b = await batchOf(s.farmId, 'broiler')
      const x = await c.saveOrder(s.actor, newId(), order(from, [{ id: newId(), item_id: null, batch_id: b.id, quantity_milli: 100_000, unit: 'bird', unit_milli: 1000, unit_price_tzs: 2000 }], { kind: 'chicks' }), true)
      await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'M', role, house_ids: role === 'worker' ? [b.house_id] : [], active: true })
      await syncOnce(s.remote)
      return { id: x, batchId: b.id }
    })
    const m = person(2)
    const remote2 = pgRemote(server, m)
    const phone = newDevice()
    await syncOnce(remote2)
    return { s, from, l, id, chicks, phone, remote2, m: { userId: m.sub, farmId: s.farmId } }
  }
  it('manager: orders, receives and pays for stock, never sees chick prices; the owner adds that cost', async () => {
    const { s, from, l, id, chicks, m, phone, remote2 } = await member('manager')
    expect((await db.purchase_orders.toArray()).map((o) => o.id)).toEqual([id])
    await c.receiveOrder(m, delivery(id, [got(l.id, 10, 600_000)]))
    await c.paySupplier(m, { supplierId: from, amount: 100_000, ...pay })
    await c.recordArrival(m, { batchId: chicks.batchId, date: TODAY, received: 95, hatchDate: null, chickCost: 0, transportCost: 0, paid: true, method: 'cash' })
    await syncOnce(remote2)
    expect(await db.ops.count()).toBe(0)
    await c.saveOrder(m, newId(), order(from, [{ id: newId(), item_id: null, batch_id: (await batchOf(s.farmId, 'kienyeji')).id, quantity_milli: 1000, unit: 'bird', unit_milli: 1000, unit_price_tzs: 1 }], { kind: 'chicks' }), true)
    await syncOnce(remote2)
    expect((await db.ops.toArray()).map((o) => o.error)).toEqual(['forbidden'])
    await on(s.a, async () => {
      await syncOnce(s.remote)
      expect(await state(s.farmId, chicks.id)).toBe('received')
      await c.recordChickCost(s.actor, { orderId: chicks.id, batchId: chicks.batchId, amount: 190_000, dueDate: null })
      await syncOnce(s.remote)
      expect(await owed(s.farmId, from)).toBe(690_000)
    })
    await on(phone, async () => { await syncOnce(remote2); expect(await owed(s.farmId, from)).toBe(500_000) })
  })
  it.each(['worker', 'vet'] as const)('%s: sees no suppliers or orders and cannot add them', async (role) => {
    const { m, remote2 } = await member(role)
    expect([await db.suppliers.count(), await db.purchase_orders.count(), await db.expenses.count()]).toEqual([0, 0, 0])
    await c.saveSupplier(m, null, supplier('Mine'))
    await syncOnce(remote2)
    expect((await db.ops.toArray()).map((o) => o.error)).toEqual(['forbidden'])
  })
})

describe('upgrading from version 0.3', () => {
  it('keeps purchases and unsent changes', async () => {
    const source = newDevice()
    const { farmId, actor } = await farmWithBirds(newId())
    await c.addExpense(actor, { expense_date: TODAY, category: 'other', description: '', supplier: 'Mill', amount_tzs: 50, batch_id: null, treatment: 'operating' }, false, 'cash')
    const name = `test-upgrade-${newId()}`
    const old = new Dexie(name)
    old.version(3).stores(Object.fromEntries(source.tables.filter((t) => !['suppliers', 'purchase_orders', 'tasks', 'task_events', 'documents', 'files', 'egg_weight_samples', 'site_layouts', 'price_observations', 'weather_observations'].includes(t.name)).map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')])))
    for (const t of old.tables) await t.bulkPut((await source.table(t.name).toArray()).map(({ supplier_id: _s, order_id: _o, order_line_id: _l, due_date: _d, ...r }) => r))
    await old.table('kv').put({ key: `cursor:${farmId}`, value: 9 })
    old.close()
    useDatabase(openDb(name))
    expect((await db.expenses.toArray())[0]).toMatchObject({ supplier: 'Mill', supplier_id: null, due_date: null })
    expect(await db.ops.count()).toBeGreaterThan(0)
    expect(await db.kv.get(`cursor:${farmId}`)).toBeUndefined()
    expect(await owed(farmId, await c.saveSupplier(actor, null, supplier()))).toBe(50)
  })
})
