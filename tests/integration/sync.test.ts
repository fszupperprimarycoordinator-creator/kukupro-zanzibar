import { describe, expect, it } from 'vitest'
import { draft, log, newDevice, pgRemote, TODAY } from '../helpers'
import { count, live, on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, useDatabase } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { syncOnce } from '../../src/data/sync'
import type { Remote } from '../../src/data/remote'
useFreshServer()

describe('offline work reaches the server once (test 9)', () => {
  it('uploads a farm made before signing in and downloads it to a second phone', async () => {
    const { b, farmId, batchId } = await twoPhones()
    await on(b, async () => {
      expect(await live(batchId)).toBe(1000)
      expect((await db.farms.get(farmId))!.version).toBe(1)
      expect(await db.flock_batches.count()).toBe(4)
      expect(await db.ops.count()).toBe(0)
    })
  })
  it('a retry after a lost reply does not duplicate deaths, stock or sales', async () => {
    const { a, remote, actor, batchId } = await twoPhones()
    useDatabase(a)
    await c.saveDailyLog(actor, log(batchId, { deaths: 3, eggs: { total: 300, cracked: 0, dirty: 0, rejected: 0 } }))
    await c.createSale(actor, { id: newId(), buyerId: null, date: TODAY, dueDate: null, charges: 0, paid: 90_000, method: 'cash', reference: '', delivery: '', notes: '', lines: [{ product: 'eggs', description: '', batchId: null, quantityMilli: 10_000, unit: 'tray', eggsPerUnit: 30, birds: 0, unitPrice: 9_000, discount: 0 }] })
    let dropped = false
    const flaky: Remote = { ...remote, rpc: async (name, args) => {
      const reply = await remote.rpc(name, args)
      if (name === 'push_ops' && !dropped) { dropped = true; throw new Error('connection lost after the server saved') }
      return reply as never
    } }
    await expect(syncOnce(flaky)).rejects.toThrow('connection lost')
    expect(await db.ops.count()).toBe(2)
    await syncOnce(flaky)
    expect(await db.ops.count()).toBe(0)
    expect(await count('bird_movements', "kind = 'death'")).toBe(1)
    expect(await count('sales')).toBe(1)
    expect(await count('inventory_movements', "kind = 'sale'")).toBe(1)
  })
  it('sends a chain of edits to the same record without a false conflict', async () => {
    const { a, remote, farmId, actor } = await twoPhones()
    useDatabase(a)
    for (const name of ['One', 'Two', 'Three']) await c.updateFarm(actor, { name })
    await syncOnce(remote)
    expect(await db.ops.count()).toBe(0)
    expect(await db.farms.get(farmId)).toMatchObject({ name: 'Three', version: 4 })
  })
  it('demo farms never leave the device', async () => {
    const owner = person(1)
    newDevice()
    await c.createFarm(owner.sub, draft(), { demo: true })
    expect(await db.ops.count()).toBe(0)
    await syncOnce(pgRemote(server, owner))
    expect(await count('farms')).toBe(0)
  })
})

