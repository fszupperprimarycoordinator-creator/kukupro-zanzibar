import { describe, expect, it } from 'vitest'
import { log, TODAY } from '../helpers'
import { count, live, on, twoPhones, useFreshServer } from '../server'
import { db, newId, useDatabase } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { differences, discard, keepMine, syncOnce, withDependents } from '../../src/data/sync'
useFreshServer()

describe('two devices (test 10)', () => {
  it('both phones’ deaths are kept', async () => {
    const { a, b, remote, actor, batchId } = await twoPhones()
    await on(a, () => c.saveDailyLog(actor, log(batchId, { deaths: 2 })))
    await on(b, async () => { await c.saveDailyLog(actor, log(batchId, { deaths: 5 })); await syncOnce(remote) })
    await on(a, async () => { await syncOnce(remote); expect(await live(batchId)).toBe(993) })
  })
  async function conflict() {
    const s = await twoPhones()
    const edit = async (changes: object) => {
      const { id, status: _s, ...f } = (await db.flock_batches.get(s.batchId))!
      await c.saveBatch(s.actor, id, { ...f, ...changes })
    }
    await on(s.b, async () => { await edit({ breed: 'Theirs', supplier: 'Their supplier' }); await syncOnce(s.remote) })
    useDatabase(s.a)
    await edit({ breed: 'Mine', notes: 'My note' })
    await c.saveDailyLog(s.actor, log(s.batchId, { deaths: 1 }))
    await syncOnce(s.remote)
    return { ...s, op: (await db.ops.toArray())[0]! }
  }
  it('stops for a decision, loses nothing, and lets deaths through meanwhile', async () => {
    const { op, batchId } = await conflict()
    expect(await db.ops.count()).toBe(1)
    expect(op.status).toBe('conflict')
    expect(differences(op).map((d) => [d.field, d.mine, d.theirs])).toEqual(expect.arrayContaining([['breed', 'Mine', 'Theirs'], ['notes', 'My note', '']]))
    expect((await db.flock_batches.get(batchId))!.breed).toBe('Mine')
    expect(await count('flock_batches', "breed = 'Theirs'")).toBe(1)
    expect(await count('bird_movements', "kind = 'death'")).toBe(1)
  })
  it('keeping mine changes only my fields', async () => {
    const { op, remote, batchId } = await conflict()
    await keepMine(op.seq!)
    await syncOnce(remote)
    expect(await db.ops.count()).toBe(0)
    expect(await db.flock_batches.get(batchId)).toMatchObject({ breed: 'Mine', supplier: 'Their supplier', notes: 'My note' })
    expect(await count('flock_batches', "breed = 'Mine' and supplier = 'Their supplier'")).toBe(1)
  })
  it('using theirs restores their record', async () => {
    const { op, remote, batchId } = await conflict()
    await discard(op.seq!)
    await syncOnce(remote)
    expect(await db.flock_batches.get(batchId)).toMatchObject({ breed: 'Theirs', notes: '' })
    expect(await live(batchId)).toBe(999)
  })
  it('a lost reply plus someone else’s edit still ends in a conflict, not an overwrite', async () => {
    const { a, b, remote, actor, farmId } = await twoPhones()
    useDatabase(a)
    await c.updateFarm(actor, { name: 'A1' })
    await c.updateFarm(actor, { district: 'A2' })
    let calls = 0
    await expect(syncOnce({ ...remote, rpc: async (n, x) => { const r = await remote.rpc(n, x); if (n === 'push_ops' && ++calls === 1) throw new Error('lost'); return r as never } })).rejects.toThrow()
    await on(b, async () => { await syncOnce(remote); await c.updateFarm(actor, { name: 'B' }); await syncOnce(remote) })
    useDatabase(a)
    await syncOnce(remote)
    expect((await db.ops.toArray())[0]).toMatchObject({ status: 'conflict' })
    expect(await count('farms', `id = '${farmId}' and name = 'B'`)).toBe(1)
  })
  it('selling the last birds twice: the second is refused by the server and can be undone', async () => {
    const { a, b, remote, actor, batchId } = await twoPhones()
    const sell = () => c.createSale(actor, { id: newId(), buyerId: null, date: TODAY, dueDate: null, charges: 0, paid: 700_000, method: 'cash', reference: '', delivery: '', notes: '', lines: [{ product: 'live_bird', description: '', batchId, quantityMilli: 700_000, unit: 'bird', eggsPerUnit: null, birds: 700, unitPrice: 1_000, discount: 0 }] })
    await on(a, sell)
    await on(b, async () => { await sell(); await syncOnce(remote) })
    useDatabase(a)
    await syncOnce(remote)
    const op = (await db.ops.toArray())[0]!
    expect(op).toMatchObject({ status: 'rejected', error: 'negative_birds' })
    expect(await count('sales')).toBe(1)
    await discard(op.seq!)
    await syncOnce(remote)
    expect(await live(batchId)).toBe(300)
    expect(await db.sales.count()).toBe(1)
  })
  it('work that builds on a refused record waits with it', async () => {
    const { a, remote, actor } = await twoPhones()
    useDatabase(a)
    const id = await c.saveBuyer(actor, null, { name: 'X', kind: 'shop', phone: '', area: '', notes: '', active: true })
    await db.ops.toCollection().modify({ status: 'rejected' })
    await c.saveBuyer(actor, id, { name: 'Y', kind: 'shop', phone: '', area: '', notes: '', active: true })
    await syncOnce(remote)
    expect(await db.ops.count()).toBe(2)
    expect(await withDependents((await db.ops.toArray())[0]!.seq!)).toHaveLength(2)
  })
})

