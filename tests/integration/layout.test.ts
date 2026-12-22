import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, log, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, openDb, useDatabase } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { discard, syncOnce } from '../../src/data/sync'
import { attentionItems } from '../../src/domain/attention'
import { addDays } from '../../src/domain/dates'
import { alertsAt, currentLayout, firstDay, houseFacts, houseSize, notPlaced, starterLayout, stateOf, tidy, type Plan } from '../../src/domain/layout'
import type { House } from '../../src/domain/schemas'

const day = (n: number) => addDays(TODAY, n)
const plan = async (farmId: string): Promise<Plan> => starterLayout(await db.houses.where('farm_id').equals(farmId).toArray(), null, newId)
const box = (o: { x_cm: number; y_cm: number; width_cm: number; depth_cm: number }) => [o.x_cm - o.width_cm / 2, o.x_cm + o.width_cm / 2, o.y_cm - o.depth_cm / 2, o.y_cm + o.depth_cm / 2] as const

describe('site plan', () => {
  it('the example fits any farm: every house once, nothing overlapping or off the plot', () => {
    for (const n of [1, 2, 4, 7, 12, 30]) for (const area of [null, 300, 6000, 200_000]) for (const floor of [null, 40, 900]) {
      const houses = Array.from({ length: n }, () => ({ id: newId(), name: 'H', production_group: 'layers', active: true, floor_area_m2: floor }) as House)
      const p = starterLayout(houses, area, newId)
      expect(notPlaced(p, houses)).toEqual([])
      expect(tidy(p)).toEqual(p)
      const solid = p.objects.filter((o) => !['gate', 'path', 'tree', 'footbath'].includes(o.kind))
      for (const o of solid) { const [l, r, t, b] = box(o); expect(Math.max(-l, r)).toBeLessThanOrEqual(p.width_cm / 2 + 1); expect(Math.max(-t, b)).toBeLessThanOrEqual(p.depth_cm / 2 + 1) }
      solid.forEach((a, i) => solid.slice(i + 1).forEach((o) => { const [l, r, t, b] = box(a), [l2, r2, t2, b2] = box(o); expect(r <= l2 || r2 <= l || b <= t2 || b2 <= t, `${n} houses, ${area} m², ${floor}: ${a.kind} on ${o.kind}`).toBe(true) }))
    }
    expect(houseSize({ floor_area_m2: 200 })).toEqual([2000, 1000])
  })
  it('saves one plan, keeps it tidy, refuses unknown and doubled houses, and is in the backup', async () => {
    newDevice()
    const { actor, farmId } = await farmWithBirds(newId())
    const p = await plan(farmId)
    await c.saveLayout(actor, p)
    const gate = p.objects.find((o) => o.kind === 'gate')!
    await c.saveLayout(actor, { ...p, objects: p.objects.map((o) => (o === gate ? { ...o, x_cm: 9e9, turn_deg: -90, name: 'Main gate' } : o)) })
    const rows = await db.site_layouts.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.objects.find((o) => o.id === gate.id)).toMatchObject({ x_cm: rows[0]!.width_cm / 2, turn_deg: 270, name: 'Main gate' })
    const house = p.objects.find((o) => o.kind === 'house')!
    await expect(c.saveLayout(actor, { ...p, objects: [...p.objects, { ...house, id: newId() }] })).rejects.toMatchObject({ values: { detail: 'layout_twice' } })
    await expect(c.saveLayout(actor, { ...p, objects: [{ ...house, house_id: newId() }] })).rejects.toMatchObject({ code: 'not_found' })
    await expect(c.saveLayout(actor, { ...p, objects: [{ ...gate, house_id: house.house_id }] })).rejects.toMatchObject({ values: { detail: 'layout_house' } })
    const file = await exportBackup(farmId)
    newDevice()
    await importBackup(file)
    expect(await db.site_layouts.toArray()).toEqual(rows)
  })
  it('shows a house exactly as recorded, on any day, and never fills a gap', async () => {
    newDevice()
    const { actor, farmId, batchId } = await farmWithBirds(newId(), 1000, day(-20))
    const houseId = (await db.flock_batches.get(batchId))!.house_id
    const facts = async (n: number) => houseFacts(houseId, await loadFarm(farmId), day(n), TODAY)[0]
    expect(await facts(0)).toMatchObject({ birds: 1000, deaths: null, weight: null, eggs: null })
    await c.saveDailyLog(actor, log(batchId, { date: day(-5), deaths: 3, eggs: { total: 700, cracked: 0, dirty: 0, rejected: 0 } }))
    await c.recordWeighing(actor, { id: newId(), batchId, date: day(-2), scale: '', observer: '', notes: '', weightsG: null, birds: 10, totalG: 15_000 })
    await c.saveDailyLog(actor, log(batchId, { date: day(-1) }))
    expect(await facts(0)).toMatchObject({ birds: 997, deaths: null, weight: { grams: 1500, date: day(-2) }, eggs: { total: 700, date: day(-5) } })
    expect(await facts(-1)).toMatchObject({ deaths: 0 })
    expect(await facts(-3)).toMatchObject({ birds: 997, weight: null, eggs: { total: 700 } })
    expect(await facts(-5)).toMatchObject({ birds: 997, deaths: 3 })
    expect(await facts(-6)).toMatchObject({ birds: 1000, deaths: null, eggs: null })
    expect(await facts(-21)).toBeUndefined()
    expect(firstDay((await loadFarm(farmId)).birds, TODAY)).toBe(day(-20))
  })
  it('a warning colours the right house, and only that one', async () => {
    newDevice()
    const { actor, farmId, batchId } = await farmWithBirds(newId(), 1000, day(-20))
    const houseId = (await db.flock_batches.get(batchId))!.house_id
    const state = async (id: string) => { const f = await loadFarm(farmId); return stateOf(alertsAt({ kind: 'house', house_id: id }, attentionItems(f, TODAY), f.batches, f.tasks)) }
    expect(await state(houseId)).toBe('ok')
    await c.saveDailyLog(actor, log(batchId, { deaths: 60 }))
    expect(await state(houseId)).toBe('urgent')
    expect(await state((await batchOf(farmId, 'broiler')).house_id)).toBe('ok')
  })
})

describe('site plan on the server', () => {
  useFreshServer()
  it('two phones, a worker and an older app', async () => {
    const s = await twoPhones()
    const mine = await on(s.a, async () => { const p = await plan(s.farmId); await c.saveLayout(s.actor, p); await syncOnce(s.remote); return p })
    // The second phone made its own first plan while offline: refused, and it can take the other one.
    await on(s.b, async () => {
      await c.saveLayout(s.actor, await plan(s.farmId))
      await syncOnce(s.remote)
      const [op] = await db.ops.toArray()
      expect(op).toMatchObject({ status: 'rejected', error: 'layout_exists' })
      expect(currentLayout(await db.site_layouts.toArray())!.objects).toEqual(mine.objects)
      await discard(op!.seq!)
      await c.saveLayout(s.actor, { ...mine, width_cm: 9000 })
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
    })
    await on(s.a, async () => {
      await syncOnce(s.remote)
      expect(await db.site_layouts.toArray()).toMatchObject([{ width_cm: 9000 }])
      await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'W', role: 'worker', house_ids: [(await batchOf(s.farmId, 'layers')).house_id], active: true })
      await syncOnce(s.remote)
    })
    newDevice()
    const remote = pgRemote(server, person(2))
    await syncOnce(remote)
    const row = (await db.site_layouts.toArray())[0]!
    expect(row.width_cm).toBe(9000)
    const push = async (r: typeof remote, m: object) => (await r.rpc<{ status: string; error: string | null }[]>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table: 'site_layouts', type: 'update', base_version: row.version, ...m }] }] }))[0]
    expect((await push(remote, { record: { ...row, width_cm: 5000 } }))!.status).toBe('rejected')
    const stranger = { ...row, objects: row.objects.map((o) => (o.house_id ? { ...o, house_id: newId() } : o)) }
    expect(await push(s.remote, { record: stranger })).toMatchObject({ error: 'layout_house' })
    const tables = async (p_schema: number) => (await s.remote.rpc<{ changes: { table: string }[] }>('pull_changes', { p_farm_id: s.farmId, p_since: 0, p_schema })).changes.map((x) => x.table)
    expect(await tables(6)).not.toContain('site_layouts')
    expect(await tables(7)).toContain('site_layouts')
  })
  it('a phone on 0.6 keeps its records and fetches everything again', async () => {
    const source = newDevice()
    const { farmId } = await farmWithBirds(newId())
    const name = `test-upgrade-${newId()}`, old = new Dexie(name)
    old.version(6).stores(Object.fromEntries(source.tables.filter((t) => !['site_layouts', 'price_observations', 'weather_observations'].includes(t.name)).map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')])))
    for (const t of old.tables) await t.bulkPut(await source.table(t.name).toArray())
    await old.table('kv').put({ key: `cursor:${farmId}`, value: 9 })
    old.close()
    useDatabase(openDb(name))
    expect(await db.ops.count()).toBeGreaterThan(0)
    expect(await db.kv.get(`cursor:${farmId}`)).toBeUndefined()
  })
})
