import { describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, log, newDevice, pgRemote, TODAY } from '../helpers'
import { count, on, person, server, twoPhones, useFreshServer } from '../server'
import { asUser } from '../../server/pg'
import { db, newId, useDatabase } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { syncOnce, type AccessMap } from '../../src/data/sync'
import type { Role } from '../../src/domain/schemas'
useFreshServer()

describe('roles on the server (test 18)', () => {
  async function withMember(role: Role, houses: 'layers' | 'none' = 'layers') {
    const s = await twoPhones()
    useDatabase(s.a)
    const layers = await batchOf(s.farmId, 'layers')
    await c.addExpense(s.actor, { expense_date: TODAY, category: 'labour', description: 'secret wage', supplier: '', amount_tzs: 5, batch_id: null, treatment: 'operating' }, true, 'cash')
    await c.saveBuyer(s.actor, null, { name: 'Private buyer', kind: 'hotel', phone: '0777', area: '', notes: '', active: true })
    await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'M', role, house_ids: houses === 'none' ? [] : [layers.house_id], active: true })
    await syncOnce(s.remote)
    const member = person(2)
    const memberRemote = pgRemote(server, member)
    newDevice()
    await syncOnce(memberRemote)
    return { ...s, member, memberRemote, memberActor: { userId: member.sub, farmId: s.farmId } }
  }
  it('worker: own house only, no money, no buyers; can log deaths', async () => {
    const { memberRemote, memberActor, batchId } = await withMember('worker')
    expect((await db.flock_batches.toArray()).map((b) => b.id)).toEqual([batchId])
    expect(await db.houses.count()).toBe(1)
    for (const t of ['expenses', 'payments', 'buyers', 'sales', 'budget_versions', 'budget_line_items', 'audit_events'] as const) expect(await db[t].count(), t).toBe(0)
    await c.saveDailyLog(memberActor, log(batchId, { deaths: 1 }))
    await syncOnce(memberRemote)
    expect(await db.ops.count()).toBe(0)
    expect(await count('bird_movements', "kind = 'death'")).toBe(1)
  })
  it('worker: the server refuses what the app would not offer', async () => {
    const { memberRemote, memberActor, batchId } = await withMember('worker')
    await c.adjustBirdCount(memberActor, { batchId, counted: 5, reason: 'x' })
    await c.updateFarm(memberActor, { name: 'Hacked' })
    await c.saveMember(memberActor, null, { phone: '+255777000003', display_name: 'Friend', role: 'owner', house_ids: [], active: true })
    await syncOnce(memberRemote)
    expect((await db.ops.toArray()).map((o) => [o.status, o.error])).toEqual([['rejected', 'forbidden'], ['rejected', 'not_found_or_forbidden'], ['rejected', 'forbidden']])
    expect(await count('farms', "name = 'Hacked'")).toBe(0)
  })
  it('manager: runs stock and sales but sees no wages or budget', async () => {
    await withMember('manager')
    expect(await db.flock_batches.count()).toBe(4)
    expect(await db.buyers.count()).toBe(1)
    expect(await db.expenses.count()).toBe(0)
    expect(await db.budget_versions.count()).toBe(0)
  })
  it.each(['buyer', 'sysadmin'] as const)('%s: receives no farm records', async (role) => {
    await withMember(role)
    for (const t of ['farms', 'flock_batches', 'bird_movements', 'sales', 'expenses', 'buyers'] as const) expect(await db[t].count(), t).toBe(0)
  })
  it('a stranger sees and changes nothing, even knowing the ids', async () => {
    const { farmId, batchId, actor } = await twoPhones()
    const stranger = person(9)
    const remote = pgRemote(server, stranger)
    expect(await remote.rpc('pull_changes', { p_farm_id: farmId, p_since: 0 })).toMatchObject({ changes: [] })
    useDatabase(newDevice())
    const own = await farmWithBirds(stranger.sub)
    await syncOnce(remote)
    // Point a row in the stranger's farm at the victim's batch.
    const record = { ...(await db.bird_movements.toArray())[0]!, id: newId(), batch_id: batchId, kind: 'death', quantity: 1 }
    const push = (farm: string, r: object) => remote.rpc<{ status: string }[]>('push_ops', { p_farm_id: farm, p_ops: [{ id: newId(), mutations: [{ table: 'bird_movements', type: 'insert', record: r }] }] })
    expect((await push(own.farmId, record))[0]!.status).toBe('rejected')
    expect((await push(farmId, { ...record, farm_id: farmId }))[0]!.status).toBe('rejected')
    expect((await push(own.farmId, { ...record, farm_id: farmId }))[0]!.status).toBe('rejected')
    expect(actor.farmId).toBe(farmId)
    const direct = await asUser(server, stranger, (tx) => tx.query('select * from farms where id = $1', [farmId]))
    expect(direct.rows).toHaveLength(0)
  })
  it('removing a member clears the farm from their phone', async () => {
    const { a, remote, actor, farmId, memberRemote } = await withMember('manager')
    const memberPhone = db
    useDatabase(a)
    const m = (await db.farm_memberships.toArray()).find((x) => x.role === 'manager')!
    const { user_id: _u, ...f } = (await db.farm_memberships.get(m.id))!
    await c.saveMember(actor, m.id, { ...f, active: false })
    await syncOnce(remote)
    await on(memberPhone, async () => {
      await syncOnce(memberRemote)
      expect(await db.farms.count()).toBe(0)
      expect(Object.keys((await db.kv.get('access'))!.value as AccessMap)).not.toContain(farmId)
    })
  })
})

describe('server rules', () => {
  it('ledgers cannot be edited and the last owner cannot be removed', async () => {
    const { a, remote, owner, farmId, actor } = await twoPhones()
    await expect(asUser(server, owner, (tx) => tx.query('update bird_movements set quantity = 1'))).rejects.toThrow(/permission denied/)
    await expect(asUser(server, owner, (tx) => tx.query('delete from sales'))).rejects.toThrow(/permission denied/)
    useDatabase(a)
    const { user_id: _u, ...me } = (await db.farm_memberships.where('farm_id').equals(farmId).first())!
    await c.saveMember(actor, me.id, { ...me, role: 'worker' })
    await syncOnce(remote)
    expect((await db.ops.toArray())[0]).toMatchObject({ status: 'rejected', error: 'last_owner' })
  })
  it('records who changed what in a log clients cannot write', async () => {
    const { a, remote, owner, actor } = await twoPhones()
    useDatabase(a)
    await c.updateFarm(actor, { name: 'Renamed' })
    await syncOnce(remote)
    const { rows } = await server.query<{ actor: string; after: { name: string } }>("select actor, after from server_audit_log where table_name = 'farms'")
    expect(rows).toMatchObject([{ actor: owner.sub, after: { name: 'Renamed' } }])
    await expect(asUser(server, owner, (tx) => tx.query('insert into server_audit_log (farm_id, table_name, record_id, action) values (gen_random_uuid(), $1, gen_random_uuid(), $1)', ['x']))).rejects.toThrow(/permission denied/)
  })
})
