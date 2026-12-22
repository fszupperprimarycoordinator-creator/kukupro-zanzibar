import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { batchOf, farmWithBirds, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { count, on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, openDb, useDatabase, type Actor } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { fetchFile, syncOnce } from '../../src/data/sync'
import { attentionItems } from '../../src/domain/attention'
import { openTasks, taskState } from '../../src/domain/tasks'
import { addDays } from '../../src/domain/dates'
import { buildReport } from '../../src/reports/build'
import { translator } from '../../src/i18n'
import type { Remote } from '../../src/data/remote'

const day = (n: number) => addDays(TODAY, n)
const task = (over: Partial<c.TaskInput> = {}): c.TaskInput => ({ title: 'Clean drinkers', notes: '', due_date: TODAY, repeat_days: null, house_id: null, assigned_to: null, urgent: false, ...over })
const doc = (over: Partial<c.DocumentInput> = {}): c.DocumentInput => ({ title: 'Label', kind: 'photo', doc_date: TODAY, expiry_date: null, notes: '', ...over })
const bytes = (n = 3) => ({ data: new Uint8Array(n).fill(7).buffer as ArrayBuffer, mime: 'image/jpeg' as const })
const add = (a: Actor, link: Parameters<typeof c.addDocument>[3], over: Partial<c.DocumentInput> = {}) => c.addDocument(a, newId(), doc(over), link, bytes())
const due = async (farmId: string) => { const f = await loadFarm(farmId); return openTasks(f.tasks, f.taskEvents).map((x) => [x.task.title, x.due]) }
const stateOf = async (id: string) => taskState((await db.tasks.get(id))!, await db.task_events.toArray())

describe('tasks', () => {
  it('done once, or due again after the last time it was done', async () => {
    newDevice()
    const { actor: a, farmId } = await farmWithBirds(newId())
    const once = await c.saveTask(a, null, task({ title: 'Fix wire', due_date: day(-2) }))
    const often = await c.saveTask(a, null, task({ repeat_days: 7, due_date: day(-9) }))
    await c.saveTask(a, null, task({ title: 'Some day', due_date: null }))
    expect(await due(farmId)).toEqual([['Clean drinkers', day(-9)], ['Fix wire', day(-2)], ['Some day', null]])
    expect(attentionItems(await loadFarm(farmId), TODAY).filter((x) => x.kind === 'task_late')).toHaveLength(2)
    const e = newId()
    await c.finishTask(a, { id: e, taskId: once, date: TODAY, note: '' })
    await c.finishTask(a, { id: e, taskId: once, date: TODAY, note: '' })
    await expect(c.finishTask(a, { id: newId(), taskId: once, date: TODAY, note: '' })).rejects.toMatchObject({ code: 'task_done' })
    await c.finishTask(a, { id: newId(), taskId: often, date: day(-3), note: 'with soap' })
    await expect(c.finishTask(a, { id: newId(), taskId: often, date: day(-3), note: '' })).rejects.toMatchObject({ code: 'task_done' })
    await expect(c.finishTask(a, { id: newId(), taskId: often, date: day(1), note: '' })).rejects.toMatchObject({ code: 'future_date' })
    expect(await due(farmId)).toEqual([['Clean drinkers', day(4)], ['Some day', null]])
    await c.undoTask(a, e, 'not finished')
    await expect(c.undoTask(a, e, 'again')).rejects.toMatchObject({ code: 'already_corrected' })
    expect(await stateOf(once)).toMatchObject({ open: true, due: day(-2), done: [] })
    await expect(c.saveTask(a, null, task({ repeat_days: 3, due_date: null }))).rejects.toBeTruthy()
    await c.cancelTask(a, often, 'sold')
    await expect(c.saveTask(a, often, task())).rejects.toMatchObject({ code: 'task_is_final' })
    expect(await stateOf(often)).toMatchObject({ open: false })
  })
  it('changing the house closes the task and makes a new one', async () => {
    newDevice()
    const { actor: a, farmId, batchId } = await farmWithBirds(newId())
    const id = await c.saveTask(a, null, task())
    expect(await c.saveTask(a, id, task({ title: 'Clean well' }))).toBe(id)
    const next = await c.saveTask(a, id, task({ house_id: (await db.flock_batches.get(batchId))!.house_id }))
    expect(next).not.toBe(id)
    expect((await db.tasks.get(id))!.status).toBe('cancelled')
    expect(await due(farmId)).toHaveLength(1)
  })
})

describe('documents on one phone', () => {
  it('kept with their file, flagged near expiry, and really deleted when removed', async () => {
    newDevice()
    const { actor: a, farmId, batchId } = await farmWithBirds(newId())
    const permit = await add(a, null, { title: 'Permit', kind: 'permit', expiry_date: day(10) })
    const old = await add(a, null, { title: 'Old', kind: 'permit', expiry_date: day(-1) })
    await add(a, { table: 'flock_batches', id: batchId })
    const kinds = async () => attentionItems(await loadFarm(farmId), TODAY).filter((x) => x.kind.startsWith('document')).map((x) => x.kind).sort()
    expect(await kinds()).toEqual(['document_expired', 'document_expiring'])
    await expect(c.addDocument(a, newId(), doc(), null, bytes(5 * 1024 * 1024 + 1))).rejects.toMatchObject({ code: 'file_too_big' })
    await expect(add(a, { table: 'sales', id: newId() })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.files.count()).toBe(3)
    await c.removeDocument(a, old, 'renewed')
    expect((await db.files.get(old))!.data).toBeNull()
    await expect(c.editDocument(a, old, doc())).rejects.toMatchObject({ code: 'document_is_final' })
    expect(await kinds()).toEqual(['document_expiring'])

    const all = await exportBackup(farmId)
    const light = await exportBackup(farmId, false)
    newDevice()
    await importBackup(light)
    expect([await db.documents.count(), await db.files.count()]).toEqual([3, 0])
    newDevice()
    await importBackup(all)
    expect(new Uint8Array((await db.files.get(permit))!.data!)).toEqual(new Uint8Array(3).fill(7))
    const before = JSON.parse(light)
    delete before.files
    for (const t of ['tasks', 'task_events', 'documents']) delete before.tables[t]
    newDevice()
    await importBackup(JSON.stringify(before))
    expect(await db.flock_batches.count()).toBe(4)
  })
  it('both new reports list what the screens show', async () => {
    newDevice()
    const { actor: a, farmId } = await farmWithBirds(newId())
    const id = await c.saveTask(a, null, task({ repeat_days: 2 }))
    await c.finishTask(a, { id: newId(), taskId: id, date: TODAY, note: 'ok' })
    await add(a, null)
    for (const report of ['tasks', 'documents'] as const) for (const lang of ['en', 'sw'] as const) for (const s of buildReport(await loadFarm(farmId), { id: report, from: day(-7), to: TODAY }, translator(lang)).sections) {
      expect(s.rows).toHaveLength(1)
      expect(s.rows[0]).toHaveLength(s.columns.length)
      if (report === 'tasks' && s.columns.length === 6) expect(s.rows[0]![3]).toBe(lang === 'en' ? 'Owner' : 'Mmiliki')
    }
  })
})

describe('across phones and roles', () => {
  useFreshServer()
  it('a photo reaches the other phone only when opened, and removing it deletes it everywhere', async () => {
    const s = await twoPhones()
    const id = await on(s.a, async () => {
      const x = await add(s.actor, { table: 'flock_batches', id: s.batchId })
      // The reply to the first upload is lost.
      let lost = false
      const flaky: Remote = { ...s.remote, upload: async (...args) => { await s.remote.upload(...args); if (!lost) { lost = true; throw new TypeError('network') } } }
      await expect(syncOnce(flaky)).rejects.toThrow()
      expect((await db.files.get(x))!.state).toBe('upload')
      await syncOnce(flaky)
      expect((await db.files.get(x))!.state).toBe('ready')
      return x
    })
    await on(s.b, async () => {
      await syncOnce(s.remote)
      expect([await db.documents.count(), await db.files.count()]).toEqual([1, 0])
      await fetchFile(s.farmId, id, s.remote)
      expect((await db.files.get(id))!.data!.byteLength).toBe(3)
      await c.removeDocument(s.actor, id, 'blurred')
      await syncOnce(s.remote)
      expect([await db.files.count(), await count('documents', "status = 'void'")]).toEqual([0, 1])
      await expect(s.remote.download(`${s.farmId}/${id}`)).rejects.toMatchObject({ status: 404 })
    })
    await on(s.a, async () => { await syncOnce(s.remote); expect(await db.files.count()).toBe(0) })
  })
  it('each role sees only its own tasks and the photos of records it can see', async () => {
    const s = await twoPhones()
    const w = person(2), v = person(3), m = person(4), stranger = person(9)
    const ids = await on(s.a, async () => {
      const [layers, broiler] = [await batchOf(s.farmId, 'layers'), await batchOf(s.farmId, 'broiler')]
      const member = (phone: string, name: string, role: 'worker' | 'vet' | 'manager', house_ids: string[] = []) => c.saveMember(s.actor, null, { phone, display_name: name, role, house_ids, active: true })
      await member('+255777000002', 'W', 'worker', [layers.house_id])
      await member('+255777000003', 'V', 'vet')
      await member('+255777000004', 'M', 'manager')
      const worker = (await db.farm_memberships.toArray()).find((x) => x.display_name === 'W')!.id
      const mine = await c.saveTask(s.actor, null, task({ title: 'For W', assigned_to: worker }))
      await c.saveTask(s.actor, null, task({ title: 'Layer house', house_id: layers.house_id }))
      const hidden = await c.saveTask(s.actor, null, task({ title: 'Broiler house', house_id: broiler.house_id }))
      await c.saveTask(s.actor, null, task({ title: 'Office' }))
      await c.addExpense(s.actor, { expense_date: TODAY, category: 'other', description: '', supplier: '', amount_tzs: 9, batch_id: null, treatment: 'operating' }, true, 'cash')
      const rent = (await db.expenses.toArray())[0]!.id
      const files = { flock: await add(s.actor, { table: 'flock_batches', id: layers.id }, { title: 'flock' }), rent: await add(s.actor, { table: 'expenses', id: rent }, { title: 'rent' }), licence: await add(s.actor, null, { title: 'licence' }), hidden: await add(s.actor, { table: 'tasks', id: hidden }, { title: 'hidden' }) }
      await syncOnce(s.remote)
      expect([await db.ops.toArray(), (await db.files.toArray()).map((f) => f.state)]).toEqual([[], ['ready', 'ready', 'ready', 'ready']])
      return { mine, layers, expense: rent, hiddenTask: hidden, ...files }
    })
    const seen = async (p: typeof w) => { newDevice(); const remote = pgRemote(server, p); await syncOnce(remote); return { remote, tasks: (await db.tasks.toArray()).map((x) => x.title).sort(), docs: (await db.documents.toArray()).map((x) => x.title).sort() } }

    const manager = await seen(m)
    expect(manager).toMatchObject({ tasks: ['Broiler house', 'For W', 'Layer house', 'Office'], docs: ['flock', 'hidden', 'licence'] })
    await expect(manager.remote.download(`${s.farmId}/${ids.rent}`)).rejects.toMatchObject({ status: 404 })
    expect((await seen(v)).tasks).toEqual([])

    const { remote, ...worker } = await seen(w)
    expect(worker).toEqual({ tasks: ['For W', 'Layer house'], docs: ['flock'] })
    const a = { userId: w.sub, farmId: s.farmId }
    await remote.download(`${s.farmId}/${ids.flock}`)
    for (const id of [ids.rent, ids.licence, ids.hidden]) await expect(remote.download(`${s.farmId}/${id}`)).rejects.toMatchObject({ status: 404 })
    await expect(pgRemote(server, stranger).download(`${s.farmId}/${ids.flock}`)).rejects.toMatchObject({ status: 404 })
    // Files cannot be placed or removed without the matching record.
    await expect(remote.upload(`${s.farmId}/${newId()}`, bytes().data, 'image/jpeg')).rejects.toMatchObject({ status: 403 })
    await expect(remote.upload(`${newId()}/${ids.flock}`, bytes().data, 'image/jpeg')).rejects.toMatchObject({ status: 403 })
    await expect(remote.remove(`${s.farmId}/${ids.flock}`)).rejects.toMatchObject({ status: 404 })

    await c.finishTask(a, { id: newId(), taskId: ids.mine, date: TODAY, note: '' })
    const own = await add(a, { table: 'tasks', id: ids.mine }, { title: 'proof' })
    await syncOnce(remote)
    expect([await db.ops.toArray(), (await db.files.get(own))!.state]).toEqual([[], 'ready'])
    const push = async (table: string, type: string, record: object, base_version?: number) => (await remote.rpc<{ status: string; error: string | null }[]>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table, type, record, base_version }] }] }))[0]
    const event = (await db.task_events.toArray())[0]!, flock = (await db.documents.get(ids.flock))!, mine = (await db.tasks.get(ids.mine))!
    expect(await push('task_events', 'insert', { ...event, id: newId(), task_id: ids.hiddenTask })).toMatchObject({ error: 'forbidden' })
    expect(await push('task_events', 'insert', { ...event, id: newId(), reverses_id: event.id })).toMatchObject({ error: 'forbidden' })
    expect(await push('tasks', 'insert', { ...mine, id: newId() })).toMatchObject({ error: 'forbidden' })
    expect((await push('tasks', 'update', { ...mine, title: 'x' }, mine.version))!.status).not.toBe('applied')
    expect((await push('documents', 'update', { ...flock, status: 'void', void_reason: 'x' }, flock.version))!.status).not.toBe('applied')
    expect(await push('documents', 'insert', { ...flock, id: newId(), linked_table: 'expenses', linked_id: ids.expense })).toMatchObject({ error: 'forbidden' })
    expect(await push('documents', 'insert', { ...flock, id: newId(), linked_table: null, linked_id: null })).toMatchObject({ error: 'forbidden' })
    await c.removeDocument(a, own, 'wrong one')
    await syncOnce(remote)
    expect(await db.ops.toArray()).toEqual([])

    await on(s.a, async () => {
      await syncOnce(s.remote)
      expect(await stateOf(ids.mine)).toMatchObject({ open: false })
      const row = (await db.tasks.get(ids.hiddenTask))!
      const owner = async (table: string, record: object, base_version: number) => (await s.remote.rpc<{ error: string | null }[]>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [{ table, type: 'update', record, base_version }] }] }))[0]
      expect(await owner('tasks', { ...row, house_id: ids.layers.house_id }, row.version)).toMatchObject({ error: 'task_is_final' })
      expect(await owner('documents', { ...flock, linked_table: null, linked_id: null }, flock.version)).toMatchObject({ error: 'document_is_final' })
      await c.saveTask(s.actor, ids.hiddenTask, task({ title: 'Broiler house', house_id: ids.layers.house_id }))
      await syncOnce(s.remote)
      expect(await db.ops.toArray()).toEqual([])
    })
  })
  it('the same task finished on two offline phones is simply done; old apps are not sent tasks', async () => {
    const s = await twoPhones()
    const id = await on(s.a, async () => { const x = await c.saveTask(s.actor, null, task()); await syncOnce(s.remote); return x })
    await on(s.b, async () => { await syncOnce(s.remote); await c.finishTask(s.actor, { id: newId(), taskId: id, date: TODAY, note: 'b' }) })
    await on(s.a, async () => { await c.finishTask(s.actor, { id: newId(), taskId: id, date: TODAY, note: 'a' }); await syncOnce(s.remote) })
    await on(s.b, async () => {
      await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
      expect((await stateOf(id)).done).toHaveLength(2)
      const tables = async (p_schema: number) => (await s.remote.rpc<{ changes: { table: string }[] }>('pull_changes', { p_farm_id: s.farmId, p_since: 0, p_schema })).changes.map((x) => x.table)
      expect(await tables(4)).not.toContain('tasks')
      expect(await tables(5)).toContain('tasks')
    })
  })
  it('a member who loses access keeps no files, except a photo that was never sent', async () => {
    const s = await twoPhones()
    await on(s.a, async () => {
      await c.saveMember(s.actor, null, { phone: '+255777000004', display_name: 'M', role: 'manager', house_ids: [], active: true })
      await add(s.actor, { table: 'flock_batches', id: s.batchId })
      await syncOnce(s.remote)
    })
    const phone = newDevice(), remote = pgRemote(server, person(4))
    await syncOnce(remote)
    await fetchFile(s.farmId, (await db.documents.toArray())[0]!.id, remote)
    const unsent = await add({ userId: person(4).sub, farmId: s.farmId }, null)
    await on(s.a, async () => { const m = (await db.farm_memberships.toArray()).find((x) => x.display_name === 'M')!; await c.saveMember(s.actor, m.id, { phone: m.phone, display_name: 'M', role: 'manager', house_ids: [], active: false }); await syncOnce(s.remote) })
    await on(phone, async () => { await syncOnce(remote).catch(() => {}); expect(await db.files.toCollection().primaryKeys()).toEqual([unsent]) })
  })
})

describe('upgrading from version 0.4', () => {
  it('keeps payments and unsent changes, and fetches everything again', async () => {
    const source = newDevice()
    const { farmId, actor } = await farmWithBirds(newId())
    await c.addExpense(actor, { expense_date: TODAY, category: 'other', description: '', supplier: '', amount_tzs: 50, batch_id: null, treatment: 'operating' }, true, 'cash')
    const name = `test-upgrade-${newId()}`
    const old = new Dexie(name)
    old.version(4).stores(Object.fromEntries(source.tables.filter((t) => !['tasks', 'task_events', 'documents', 'files', 'egg_weight_samples', 'site_layouts', 'price_observations', 'weather_observations'].includes(t.name)).map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')])))
    for (const t of old.tables) await t.bulkPut((await source.table(t.name).toArray()).map(({ order_id: _o, ...r }) => r))
    await old.table('kv').put({ key: `cursor:${farmId}`, value: 9 })
    old.close()
    useDatabase(openDb(name))
    expect((await db.payments.toArray())[0]).toMatchObject({ amount_tzs: 50, order_id: null })
    expect(await db.ops.count()).toBeGreaterThan(0)
    expect(await db.kv.get(`cursor:${farmId}`)).toBeUndefined()
    await add(actor, null)
    expect(await db.files.count()).toBe(1)
  })
})
