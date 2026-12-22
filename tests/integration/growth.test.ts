import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, log, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { on, person, server, twoPhones, useFreshServer } from '../server'
import { syncOnce } from '../../src/data/sync'
import { db, newId, openDb, useDatabase, type Actor } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { attentionItems } from '../../src/domain/attention'
import { feedConversion, weighings } from '../../src/domain/growth'
import { addDays } from '../../src/domain/dates'
import { buildReport, type ReportRequest } from '../../src/reports/build'
import { translator } from '../../src/i18n'

const day = (n: number) => addDays(TODAY, n)
const weigh = (batchId: string, n: number, over: Partial<c.WeighingInput> = {}): c.WeighingInput => ({ id: newId(), batchId, date: day(n), scale: '', observer: '', notes: '', weightsG: null, birds: 20, totalG: 20_000, ...over })
const target = (over: object = {}) => ({ name: 'Strain', production_group: 'layers' as const, points: [{ age_days: 50, low_g: 1500, high_g: 1800 }, { age_days: 10, low_g: 1500, high_g: 1800 }], source: 'Test table', checked_on: null, status: 'user_entered' as const, notes: '', active: true, ...over })

describe('recording weighings', () => {
  let a: Actor, farmId: string, batchId: string
  beforeEach(async () => { newDevice(); ({ actor: a, farmId, batchId } = await farmWithBirds(newId(), 1000, day(-30))) })

  it('saves once, refuses impossible weighings and keeps corrected ones', async () => {
    const one = weigh(batchId, -1)
    await c.recordWeighing(a, one)
    await c.recordWeighing(a, one)
    expect(await db.weight_samples.count()).toBe(1)
    await expect(c.recordWeighing(a, weigh(batchId, 1))).rejects.toMatchObject({ code: 'future_date' })
    await expect(c.recordWeighing(a, weigh(batchId, 0, { birds: 1001, totalG: 1_001_000 }))).rejects.toMatchObject({ code: 'sample_too_big', values: { present: 1000 } })
    await expect(c.recordWeighing(a, weigh(batchId, 0, { totalG: 20 }))).rejects.toMatchObject({ code: 'weight_unlikely' })
    await expect(c.recordWeighing(a, weigh(batchId, 0, { weightsG: [] }))).rejects.toMatchObject({ code: 'no_weights' })
    // One mistyped bird hides inside a normal average, so each weight is checked.
    await expect(c.recordWeighing(a, weigh(batchId, 0, { weightsG: [1000, 1000, 1] }))).rejects.toMatchObject({ values: { detail: 'weight_unlikely' } })
    await c.reverseWeighing(a, one.id, 'wrong flock')
    await expect(c.reverseWeighing(a, one.id, 'again')).rejects.toMatchObject({ code: 'already_corrected' })
    expect(weighings(batchId, (await loadFarm(farmId)).weights)).toEqual([])
    expect(await db.weight_samples.count()).toBe(2)
  })
  it('feed conversion uses the daily log and says when days are missing', async () => {
    const feed = (await db.inventory_items.toArray()).find((i) => i.category === 'feed')!
    await c.recordStock(a, { itemId: feed.id, kind: 'opening', quantityMilli: 5_000_000, entered: '5000', unit: 'kg', date: day(-30), batchId: null, cost: null, supplier: '', paid: true, method: 'cash', lot: '', expiryDate: null, notes: '' })
    await c.recordWeighing(a, weigh(batchId, -3))
    await c.recordWeighing(a, weigh(batchId, 0, { totalG: 24_000 }))
    const give = (n: number) => c.saveDailyLog(a, log(batchId, { date: day(n), feeds: [{ itemId: feed.id, quantityMilli: 100_000, entered: '100', unit: 'kg' }] }))
    await give(-3); await give(-2)
    expect(feedConversion(batchId, await loadFarm(farmId))).toMatchObject({ ok: false, reason: 'feed', values: { n: 1, days: 3 } })
    await give(-1)
    expect(feedConversion(batchId, await loadFarm(farmId))).toMatchObject({ ok: true, feedKg: 300, gainKg: 200, fcr: 1.5 })
    const report = buildReport(await loadFarm(farmId), { id: 'feed', from: day(-10), to: TODAY } as ReportRequest, translator('en'))
    expect(report.sections[1]!.rows.map((r) => r.slice(4, 8))).toEqual([[300, 200, 1.5, 1.5]])
  })
  it('targets need a source; a light flock of known age raises one alert', async () => {
    await expect(c.saveProfile(a, null, target({ source: '' }))).rejects.toMatchObject({ values: { detail: 'target_source' } })
    await expect(c.saveProfile(a, null, target({ status: 'verified' }))).rejects.toMatchObject({ values: { detail: 'target_verified' } })
    await expect(c.saveProfile(a, null, target({ points: [{ age_days: 1, low_g: 90, high_g: 80 }] }))).rejects.toMatchObject({ values: { detail: 'target_range' } })
    const id = await c.saveProfile(a, null, target())
    await c.chooseProfile(a, batchId, id)
    await c.recordWeighing(a, weigh(batchId, 0))
    const light = async () => attentionItems(await loadFarm(farmId), TODAY).filter((x) => x.kind === 'underweight')
    expect(await light()).toEqual([])
    const { id: _i, farm_id: _f, created_at: _c, updated_at: _u, created_by: _cb, updated_by: _ub, version: _v, status: _s, ...b } = (await db.flock_batches.get(batchId))!
    await expect(c.saveBatch(a, batchId, { ...b, hatch_date: TODAY })).rejects.toMatchObject({ code: 'hatch_after_arrival' })
    await c.saveBatch(a, batchId, { ...b, hatch_date: day(-30) })
    expect(await light()).toMatchObject([{ severity: 'attention', values: { kg: '1.00', low: '1.50' } }])
    await c.saveProfile(a, id, target({ status: 'illustrative' }))
    expect(await light()).toMatchObject([{ severity: 'info' }])
  })
  it('a backup restores weighings and targets', async () => {
    await c.chooseProfile(a, batchId, await c.saveProfile(a, null, target()))
    await c.recordWeighing(a, weigh(batchId, 0, { weightsG: [900, 1100] }))
    const file = await exportBackup(farmId)
    newDevice()
    await importBackup(file)
    expect(await db.weight_samples.toArray()).toMatchObject([{ weights_g: [900, 1100], birds: 2 }])
    expect((await db.flock_batches.toArray()).some((b) => b.growth_profile_id)).toBe(true)
  })
})

describe('growth records across phones', () => {
  useFreshServer()
  type Push = { status: string; error: string | null }[]
  it('syncs weighings and targets, and an older app is not sent tables it cannot store', async () => {
    const s = await twoPhones()
    const id = await on(s.a, async () => {
      await c.recordWeighing(s.actor, weigh(s.batchId, 0, { weightsG: [900, 1100] }))
      const p = await c.saveProfile(s.actor, null, target())
      await c.chooseProfile(s.actor, s.batchId, p)
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
      return p
    })
    await on(s.b, async () => {
      await syncOnce(s.remote)
      expect(await db.weight_samples.toArray()).toMatchObject([{ weights_g: [900, 1100], total_g: 2000 }])
      expect(await db.flock_batches.get(s.batchId)).toMatchObject({ growth_profile_id: id })
      const tables = async (p_schema: number) => (await s.remote.rpc<{ changes: { table: string }[] }>('pull_changes', { p_farm_id: s.farmId, p_since: 0, p_schema })).changes.map((x) => x.table)
      expect(await tables(2)).not.toContain('weight_samples')
      expect(await tables(3)).toContain('breed_profiles')
      // An older app edits the flock without knowing about targets: the choice survives.
      const { growth_profile_id: _, ...old } = (await db.flock_batches.get(s.batchId))!
      const [r] = await s.remote.rpc<Push>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table: 'flock_batches', type: 'update', record: { ...old, notes: 'old app' }, base_version: old.version }] }] })
      expect(r).toMatchObject({ status: 'applied' })
      await syncOnce(s.remote)
      expect(await db.flock_batches.get(s.batchId)).toMatchObject({ notes: 'old app', growth_profile_id: id })
    })
  })
  it('the server checks sums, limits, reversals and changes by itself', async () => {
    const s = await twoPhones()
    await on(s.a, async () => {
      const w = weigh(s.batchId, 0, { weightsG: [900, 1100] })
      await c.recordWeighing(s.actor, w)
      await syncOnce(s.remote)
      const row = (await db.weight_samples.get(w.id))!
      const push = async (type: string, change: object) => (await s.remote.rpc<Push>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table: 'weight_samples', type, record: { ...row, ...(type === 'insert' ? { id: newId() } : {}), ...change }, base_version: row.version }] }] }))[0]
      expect(await push('insert', {})).toMatchObject({ status: 'applied' })
      expect(await push('insert', { total_g: 2001 })).toMatchObject({ error: 'weights_mismatch' })
      for (const bad of [{ weights_g: [5, 1995] }, { birds: 3 }, { method: 'group' }, { method: 'group', weights_g: [], total_g: 5 }]) expect(await push('insert', bad)).toMatchObject({ status: 'rejected' })
      expect(await push('insert', { reverses_id: row.id, birds: 1, weights_g: [2000] })).toMatchObject({ error: 'invalid_reversal' })
      expect(await push('update', { notes: 'x' })).toMatchObject({ status: 'rejected' })
    })
  })
  it('a worker weighs birds in their own house only, and cannot set targets or correct', async () => {
    const s = await twoPhones()
    const other = await on(s.a, async () => {
      const layers = await batchOf(s.farmId, 'layers')
      const chotara = await batchOf(s.farmId, 'chotara')
      await c.recordArrival(s.actor, { batchId: chotara.id, date: TODAY, received: 50, hatchDate: null, chickCost: 0, transportCost: 0, paid: true, method: 'cash' })
      await c.recordWeighing(s.actor, weigh(chotara.id, 0))
      await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'W', role: 'worker', house_ids: [layers.house_id], active: true })
      await syncOnce(s.remote)
      return { row: (await db.weight_samples.toArray())[0]!, birds: await db.bird_movements.where('batch_id').equals(chotara.id).toArray(), batch: (await db.flock_batches.get(chotara.id))! }
    })
    const m = person(2)
    const remote = pgRemote(server, m)
    const w = { userId: m.sub, farmId: s.farmId }
    newDevice()
    await syncOnce(remote)
    expect(await db.weight_samples.count()).toBe(0)
    const own = weigh(s.batchId, 0)
    await c.recordWeighing(w, own)
    await syncOnce(remote)
    expect(await db.ops.count()).toBe(0)
    await db.flock_batches.put(other.batch)
    await db.bird_movements.bulkPut(other.birds)
    await c.recordWeighing(w, weigh(other.batch.id, 0))
    await c.reverseWeighing(w, own.id, 'x')
    await c.saveProfile(w, null, target())
    await syncOnce(remote)
    expect((await db.ops.toArray()).map((o) => o.error)).toEqual(['forbidden', 'forbidden', 'forbidden'])
  })
})

describe('upgrading from version 0.2', () => {
  it('keeps flocks and unsent changes, and fetches everything again', async () => {
    const name = `test-upgrade-${newId()}`
    const source = newDevice()
    const { farmId, batchId, actor } = await farmWithBirds(newId())
    const old = new Dexie(name)
    old.version(2).stores(Object.fromEntries(source.tables.filter((t) => !['weight_samples', 'breed_profiles', 'egg_weight_samples', 'site_layouts', 'price_observations', 'weather_observations'].includes(t.name)).map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')])))
    for (const t of old.tables) await t.bulkPut((await source.table(t.name).toArray()).map(({ growth_profile_id: _g, ...r }) => r))
    await old.table('kv').put({ key: `cursor:${farmId}`, value: 99 })
    old.close()
    useDatabase(openDb(name))
    expect(await db.flock_batches.get(batchId)).toMatchObject({ growth_profile_id: null })
    expect(await db.ops.count()).toBeGreaterThan(0)
    expect(await db.kv.get(`cursor:${farmId}`)).toBeUndefined()
    await c.recordWeighing(actor, weigh(batchId, 0))
    expect(await db.weight_samples.count()).toBe(1)
  })
})
