import { beforeEach, describe, expect, it } from 'vitest'
import { batchOf, draft, farmWithBirds, log, newDevice, TODAY } from '../helpers'
import { db, newId, openDb, useDatabase } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { liveBirds } from '../../src/domain/flock'
import { stockOnHand } from '../../src/domain/inventory'
import { saleBalance } from '../../src/domain/finance'
import { addDays } from '../../src/domain/dates'
import { GROUPS } from '../../src/domain/schemas'

const user = newId()
const live = async (batchId: string) => liveBirds(await db.bird_movements.where('batch_id').equals(batchId).toArray())
const itemNamed = async (farmId: string, name: string) => (await db.inventory_items.where('farm_id').equals(farmId).toArray()).find((i) => i.name === name)!
const onHand = async (id: string) => stockOnHand(await db.inventory_movements.where('item_id').equals(id).toArray())
beforeEach(() => { newDevice() })

describe('farm set-up (tests 1, 6)', () => {
  it('creates four groups with a house and a planned batch each, and no live birds', async () => {
    const farmId = await c.createFarm(user, draft())
    for (const g of GROUPS) {
      const b = await batchOf(farmId, g)
      expect(b).toMatchObject({ status: 'planned', birds_ordered: 1000 })
      expect((await db.houses.get(b.house_id))!.production_group).toBe(g)
      expect(await live(b.id)).toBe(0)
    }
    expect((await db.budget_line_items.toArray()).every((l) => l.confidence === 'missing' && l.unit_price_tzs === 0)).toBe(true)
  })
  it('rejects a duplicate batch code and a second flock in a single-flock house', async () => {
    const { actor, farmId } = await farmWithBirds(user)
    const layers = await batchOf(farmId, 'layers')
    const { id: _id, status: _s, ...fields } = layers
    await expect(c.saveBatch(actor, null, fields)).rejects.toMatchObject({ code: 'code_in_use' })
    const second = await c.saveBatch(actor, null, { ...fields, code: 'LAY-2' })
    await expect(c.recordArrival(actor, { batchId: second, date: TODAY, received: 10, hatchDate: null, chickCost: 0, transportCost: 0, paid: true, method: 'cash' })).rejects.toMatchObject({ code: 'house_occupied' })
  })
})

describe('daily log (tests 7, 8, 12)', () => {
  it('updates birds, feed and eggs once, even when saved twice', async () => {
    const { actor, farmId, batchId } = await farmWithBirds(user)
    const feed = await itemNamed(farmId, 'Layer mash')
    const input = log(batchId, { deaths: 3, culls: 1, feeds: [{ itemId: feed.id, quantityMilli: 110_000, entered: '110', unit: 'kg' }], eggs: { total: 700, cracked: 10, dirty: 5, rejected: 0 } })
    await c.recordStock(actor, { itemId: feed.id, kind: 'purchase', quantityMilli: 500_000, entered: '10', unit: 'bag', date: TODAY, batchId: null, cost: 600_000, supplier: '', paid: true, method: 'cash', lot: '', expiryDate: null, notes: '' })
    await c.saveDailyLog(actor, input)
    await c.saveDailyLog(actor, input)
    expect(await live(batchId)).toBe(996)
    expect(await onHand(feed.id)).toBe(390_000)
    expect(await onHand((await itemNamed(farmId, 'Eggs')).id)).toBe(685_000)
  })
  it('refuses a count below zero and writes nothing', async () => {
    const { actor, batchId } = await farmWithBirds(user, 10)
    const before = await db.ops.count()
    await expect(c.saveDailyLog(actor, log(batchId, { deaths: 11 }))).rejects.toMatchObject({ code: 'negative_birds', values: { available: 10 } })
    expect(await db.daily_flock_logs.count()).toBe(0)
    expect(await db.ops.count()).toBe(before)
  })
  it('refuses deaths before arrival, future dates and impossible egg breakdowns', async () => {
    const { actor, batchId } = await farmWithBirds(user)
    await expect(c.saveDailyLog(actor, log(batchId, { deaths: 1, date: addDays(TODAY, -1) }))).rejects.toMatchObject({ code: 'negative_birds' })
    await expect(c.saveDailyLog(actor, log(batchId, { date: addDays(TODAY, 1) }))).rejects.toMatchObject({ code: 'future_date' })
    await expect(c.saveDailyLog(actor, log(batchId, { eggs: { total: 5, cracked: 6, dirty: 0, rejected: 0 } }))).rejects.toMatchObject({ code: 'invalid_field' })
  })
  it('corrects with a reason, once, and keeps the original', async () => {
    const { actor, batchId } = await farmWithBirds(user)
    await c.saveDailyLog(actor, log(batchId, { deaths: 30 }))
    const death = (await db.bird_movements.toArray()).find((m) => m.kind === 'death')!
    await expect(c.reverseBirds(actor, death.id, ' ')).rejects.toMatchObject({ code: 'reason_required' })
    await c.reverseBirds(actor, death.id, 'Typed 30, was 3')
    await expect(c.reverseBirds(actor, death.id, 'again')).rejects.toMatchObject({ code: 'already_corrected' })
    expect(await live(batchId)).toBe(1000)
    expect(await db.bird_movements.get(death.id)).toBeDefined()
    expect((await db.audit_events.toArray())[0]).toMatchObject({ action: 'correct_birds', reason: 'Typed 30, was 3' })
  })
  it('two quick saves cannot both take the last birds', async () => {
    const { actor, batchId } = await farmWithBirds(user, 5)
    const results = await Promise.allSettled([c.saveDailyLog(actor, log(batchId, { deaths: 4 })), c.saveDailyLog(actor, log(batchId, { deaths: 4 }))])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await live(batchId)).toBe(1)
  })
})

describe('transfers', () => {
  it('moves birds between batches and undoes both halves together', async () => {
    const { actor, farmId, batchId } = await farmWithBirds(user)
    const other = await batchOf(farmId, 'chotara')
    await c.recordArrival(actor, { batchId: other.id, date: TODAY, received: 100, hatchDate: null, chickCost: 0, transportCost: 0, paid: true, method: 'cash' })
    await c.transferBirds(actor, { from: batchId, to: other.id, quantity: 40, date: TODAY, notes: '' })
    expect([await live(batchId), await live(other.id)]).toEqual([960, 140])
    const half = (await db.bird_movements.toArray()).find((m) => m.kind === 'transfer_in')!
    await c.reverseBirds(actor, half.id, 'wrong house')
    expect([await live(batchId), await live(other.id)]).toEqual([1000, 100])
  })
})

describe('sales (test 16)', () => {
  const eggLine: c.SaleLineInput = { product: 'eggs', description: '', batchId: null, quantityMilli: 10_000, unit: 'tray', eggsPerUnit: 30, birds: 0, unitPrice: 9_000, discount: 0 }
  const birdLine = (batchId: string): c.SaleLineInput => ({ product: 'live_bird', description: '', batchId, quantityMilli: 20_000, unit: 'bird', eggsPerUnit: null, birds: 20, unitPrice: 10_000, discount: 5_000 })
  it('takes stock, leaves a balance, then voids everything back', async () => {
    const { actor, farmId, batchId } = await farmWithBirds(user)
    await c.saveDailyLog(actor, log(batchId, { eggs: { total: 700, cracked: 0, dirty: 0, rejected: 0 } }))
    const buyerId = await c.saveBuyer(actor, null, { name: 'Hotel', kind: 'hotel', phone: '', area: '', notes: '', active: true })
    const input: c.SaleInput = { id: newId(), buyerId, date: TODAY, dueDate: null, lines: [eggLine, birdLine(batchId)], charges: 3_000, paid: 100_000, method: 'cash', reference: '', delivery: '', notes: '' }
    await c.createSale(actor, input)
    await c.createSale(actor, input)
    const eggs = await itemNamed(farmId, 'Eggs')
    expect(await onHand(eggs.id)).toBe(400_000)
    expect(await live(batchId)).toBe(980)
    const balance = async () => saleBalance((await db.sales.get(input.id))!, await db.payments.toArray())
    expect((await db.sales.get(input.id))!.total_tzs).toBe(90_000 + 195_000 + 3_000)
    expect(await balance()).toBe(188_000)
    await expect(c.payForSale(actor, input.id, 188_001, TODAY, 'cash', '')).rejects.toMatchObject({ code: 'payment_too_big' })
    await c.payForSale(actor, input.id, 188_000, TODAY, 'mobile_money', '')
    expect(await balance()).toBe(0)
    await c.voidSale(actor, input.id, 'Entered twice')
    expect(await onHand(eggs.id)).toBe(700_000)
    expect(await live(batchId)).toBe(1000)
    expect((await db.payments.toArray()).reduce((a, p) => a + (p.reverses_id ? -1 : 1) * p.amount_tzs, 0)).toBe(0)
  })
  it('refuses eggs that are not in stock and credit without a named buyer', async () => {
    const { actor, batchId } = await farmWithBirds(user)
    const base = { id: newId(), buyerId: null, date: TODAY, dueDate: null, charges: 0, method: 'cash' as const, reference: '', delivery: '', notes: '' }
    await expect(c.createSale(actor, { ...base, lines: [eggLine], paid: 90_000 })).rejects.toMatchObject({ code: 'not_enough_eggs' })
    await expect(c.createSale(actor, { ...base, lines: [birdLine(batchId)], paid: 0 })).rejects.toMatchObject({ code: 'credit_needs_buyer' })
    expect(await db.sales.count()).toBe(0)
  })
})

describe('persistence and backup (test 11)', () => {
  it('survives closing and reopening the database', async () => {
    const { actor, batchId } = await farmWithBirds(user)
    await c.saveDailyLog(actor, log(batchId, { deaths: 2 }))
    const name = db.name
    db.close()
    useDatabase(openDb(name))
    expect(await live(batchId)).toBe(998)
  })
  it('restores on another device and refuses damaged files', async () => {
    const { actor, farmId, batchId } = await farmWithBirds(user)
    await c.saveDailyLog(actor, log(batchId, { deaths: 2 }))
    const text = await exportBackup(farmId)
    await expect(importBackup(text)).rejects.toMatchObject({ code: 'farm_exists' })
    newDevice()
    for (const bad of ['', '{}', text.replace('"kind":"death","quantity":2', '"kind":"death","quantity":-2')]) await expect(importBackup(bad)).rejects.toMatchObject({ code: 'backup_invalid' })
    expect(await db.farms.count()).toBe(0)
    await importBackup(text)
    expect(await live(batchId)).toBe(998)
    expect(await db.ops.count()).toBeGreaterThan(0)
  })
})
