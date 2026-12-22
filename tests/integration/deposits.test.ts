import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, type Actor } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { syncOnce } from '../../src/data/sync'
import { attentionItems } from '../../src/domain/attention'
import { cashFlow, depositUse, profitAndLoss } from '../../src/domain/finance'
import { accounts } from '../../src/domain/purchasing'
import { addDays } from '../../src/domain/dates'

const day = (n: number) => addDays(TODAY, n)
const supplier = { name: 'Mill', supplies: ['feed' as const], phone: '', area: '', terms: '', source: '', checked_on: null, notes: '', active: true }
const feed = async () => (await db.inventory_items.toArray()).find((i) => i.category === 'feed')!.id
const stockOrder = async (a: Actor, from: string, bags = 10) => {
  const line = { id: newId(), item_id: await feed(), batch_id: null, quantity_milli: bags * 1000, unit: 'bag', unit_milli: 50_000, unit_price_tzs: 60_000 }
  const id = await c.saveOrder(a, newId(), { supplier_id: from, kind: 'stock', order_date: day(-10), expected_date: null, terms: '', notes: '', lines: [line] }, true)
  const receive = (bags: number, cost: number, paid = false) => { const d = newId(); return c.receiveOrder(a, { id: d, orderId: id, date: TODAY, lines: [{ lineId: line.id, quantityMilli: bags * 1000, entered: String(bags), cost, lot: '', expiryDate: null }], deliveryCharge: 0, paid, method: 'cash', dueDate: null, notes: '' }).then(() => d) }
  return { id, receive }
}
const pay = (orderId: string, amount: number) => ({ orderId, amount, date: TODAY, method: 'cash' as const, reference: '' })
const unused = async (farmId: string, id: string) => { const f = await loadFarm(farmId); return depositUse(f.expenses, f.payments).unused.get(id) ?? 0 }
const cash = async (farmId: string) => cashFlow(await loadFarm(farmId), day(-30), TODAY)
const account = async (farmId: string, id: string) => accounts(await loadFarm(farmId), TODAY).find((x) => x.supplierId === id)

describe('money paid before delivery', () => {
  let a: Actor, farmId: string, from: string
  beforeEach(async () => { newDevice(); ({ actor: a, farmId } = await farmWithBirds(newId(), 100, day(-30))); from = await c.saveSupplier(a, null, supplier) })

  it('leaves cash but is no cost; deliveries use it up, and "paid now" pays only the rest', async () => {
    const o = await stockOrder(a, from)
    await c.payDeposit(a, pay(o.id, 300_000))
    expect(await cash(farmId)).toMatchObject({ net: -300_000, payables: 0, advances: 300_000 })
    expect(await account(farmId, from)).toMatchObject({ owed: 0, advance: 300_000 })
    expect(profitAndLoss(await loadFarm(farmId), day(-30), TODAY).result).toBe(0)
    await o.receive(4, 240_000)
    expect(await cash(farmId)).toMatchObject({ net: -300_000, payables: 0, advances: 60_000 })
    await o.receive(3, 180_000)
    expect(await cash(farmId)).toMatchObject({ net: -300_000, payables: 120_000, advances: 0 })
    expect((await account(farmId, from))!.owed).toBe(120_000)
    await c.payDeposit(a, pay(o.id, 200_000))
    await o.receive(3, 180_000, true)
    // 80,000 was left in advance, so 100,000 is paid now.
    expect(await cash(farmId)).toMatchObject({ net: -600_000, payables: 0, advances: 0 })
  })
  it('a bill cannot be paid twice, and a corrected delivery gives the deposit back', async () => {
    const o = await stockOrder(a, from)
    await c.payDeposit(a, pay(o.id, 200_000))
    const d = await o.receive(5, 300_000)
    const bill = (await db.expenses.toArray()).find((e) => e.order_id === o.id)!
    await expect(c.payExpense(a, bill.id, 100_001, TODAY, 'cash', '')).rejects.toMatchObject({ code: 'payment_too_big' })
    await c.payExpense(a, bill.id, 100_000, TODAY, 'cash', '')
    expect((await cash(farmId)).payables).toBe(0)
    await c.reverseStock(a, d, 'counted wrongly')
    expect(await unused(farmId, o.id)).toBe(200_000)
    expect(await cash(farmId)).toMatchObject({ net: -200_000, payables: 0 })
  })
  it('only unused money can be returned; it lowers purchases, not income', async () => {
    const o = await stockOrder(a, from)
    await c.payDeposit(a, pay(o.id, 300_000))
    await o.receive(4, 240_000)
    await expect(c.recordRefund(a, pay(o.id, 60_001))).rejects.toMatchObject({ code: 'refund_too_big', values: { balance: 60_000 } })
    await c.endOrder(a, o.id, 'no more feed')
    const flagged = async () => attentionItems(await loadFarm(farmId), TODAY).filter((x) => x.kind === 'order_advance')
    expect(await flagged()).toMatchObject([{ values: { amount: 60_000, supplier: 'Mill' } }])
    await expect(c.payDeposit(a, pay(o.id, 1))).rejects.toMatchObject({ code: 'order_is_final' })
    await c.recordRefund(a, pay(o.id, 60_000))
    expect(await flagged()).toEqual([])
    expect(await cash(farmId)).toMatchObject({ received: 0, paidOperating: 240_000, advances: 0, payables: 0 })
    const [deposit, refund] = ['out', 'in'].map((x) => async () => (await db.payments.toArray()).find((p) => p.order_id === o.id && p.direction === x)!)
    await expect(c.reversePayment(a, (await deposit!()).id, 'typo')).rejects.toMatchObject({ code: 'deposit_returned' })
    await c.reversePayment(a, (await refund!()).id, 'typo')
    expect(await cash(farmId)).toMatchObject({ net: -300_000, advances: 60_000 })
    await c.reversePayment(a, (await deposit!()).id, 'typo')
    expect(await cash(farmId)).toMatchObject({ net: 0, payables: 240_000 })
  })
  it('a deposit smaller than what was returned cannot be undone first', async () => {
    const o = await stockOrder(a, from)
    await c.payDeposit(a, pay(o.id, 100))
    await c.recordRefund(a, pay(o.id, 40))
    const p = (await db.payments.toArray()).find((x) => x.direction === 'out')!
    await expect(c.reversePayment(a, p.id, 'typo')).rejects.toMatchObject({ code: 'deposit_returned' })
  })
  it('chicks: the deposit covers the arrival', async () => {
    const b = await batchOf(farmId, 'broiler')
    const id = await c.saveOrder(a, newId(), { supplier_id: from, kind: 'chicks', order_date: day(-10), expected_date: null, terms: '', notes: '', lines: [{ id: newId(), item_id: null, batch_id: b.id, quantity_milli: 100_000, unit: 'bird', unit_milli: 1000, unit_price_tzs: 2000 }] }, true)
    await c.payDeposit(a, pay(id, 150_000))
    await c.recordArrival(a, { batchId: b.id, date: TODAY, received: 100, hatchDate: null, chickCost: 200_000, transportCost: 0, paid: true, method: 'cash' })
    expect(await cash(farmId)).toMatchObject({ net: -200_000, payables: 0, advances: 0 })
  })
})

describe('deposits on the server', () => {
  useFreshServer()
  it('managers see deposits for stock but not for chicks; old apps are not sent them', async () => {
    const s = await twoPhones()
    await on(s.a, async () => {
      const from = await c.saveSupplier(s.actor, null, supplier)
      const stock = await stockOrder(s.actor, from)
      const b = await batchOf(s.farmId, 'broiler')
      const chicks = await c.saveOrder(s.actor, newId(), { supplier_id: from, kind: 'chicks', order_date: day(-1), expected_date: null, terms: '', notes: '', lines: [{ id: newId(), item_id: null, batch_id: b.id, quantity_milli: 100_000, unit: 'bird', unit_milli: 1000, unit_price_tzs: 2000 }] }, true)
      await c.payDeposit(s.actor, pay(stock.id, 111))
      await c.payDeposit(s.actor, pay(chicks, 222))
      await c.recordRefund(s.actor, pay(chicks, 22))
      await c.reversePayment(s.actor, (await db.payments.toArray()).find((p) => p.amount_tzs === 22)!.id, 'typo')
      await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'M', role: 'manager', house_ids: [], active: true })
      await syncOnce(s.remote)
      expect(await db.ops.toArray()).toEqual([])
      const draftId = await c.saveOrder(s.actor, newId(), { ...(await db.purchase_orders.get(stock.id))!, lines: [{ ...(await db.purchase_orders.get(stock.id))!.lines[0]!, id: newId() }] }, false)
      await syncOnce(s.remote)
      const row = (await db.payments.toArray()).find((p) => p.amount_tzs === 111)!
      const push = async (over: object) => (await s.remote.rpc<{ error: string | null; status: string }[]>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table: 'payments', type: 'insert', record: { ...row, id: newId(), ...over } }] }] }))[0]
      expect(await push({ order_id: draftId })).toMatchObject({ status: 'rejected', error: 'order_is_draft' })
      expect(await push({ order_id: null })).toMatchObject({ status: 'rejected' })
      const amounts = async (p_schema: number) => (await s.remote.rpc<{ changes: { table: string }[] }>('pull_changes', { p_farm_id: s.farmId, p_since: 0, p_schema })).changes.filter((x) => x.table === 'payments').length
      expect([await amounts(4), await amounts(5)]).toEqual([0, 4])
    })
    newDevice()
    const remote = pgRemote(server, person(2))
    await syncOnce(remote)
    expect((await db.payments.toArray()).map((p) => p.amount_tzs)).toEqual([111])
    const m = { userId: person(2).sub, farmId: s.farmId }
    await c.payDeposit(m, pay((await db.purchase_orders.toArray()).find((o) => o.status === 'ordered')!.id, 5))
    await syncOnce(remote)
    expect(await db.ops.count()).toBe(0)
  })
})
