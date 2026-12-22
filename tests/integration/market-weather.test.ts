import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { batchOf, farmWithBirds, newDevice, pgRemote, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { on, person, server, twoPhones, useFreshServer } from '../server'
import { db, newId, openDb, useDatabase } from '../../src/data/db'
import * as c from '../../src/data/commands'
import { exportBackup, importBackup } from '../../src/data/backup'
import { syncOnce } from '../../src/data/sync'
import { choosePlace, refreshForecast, savedForecast } from '../../src/data/weather'
import { addDays } from '../../src/domain/dates'
import { isOld, priceSeries, priceTrend } from '../../src/domain/market'
import { readForecast } from '../../src/domain/weather'
import { buildReport } from '../../src/reports/build'
import { translator } from '../../src/i18n'
import { trialSql } from '../../scripts/trial-sql'

const day = (n: number) => addDays(TODAY, n)
const price = (ago: number, tzs: number, more: Partial<c.PriceInput> = {}): c.PriceInput => ({ observed_on: day(-ago), product: 'eggs', detail: '', unit: 'tray', price_tzs: tzs, level: 'retail', market: 'Darajani', source_kind: 'seen', source: '', confidence: 'sure', notes: '', ...more })
const reading = (more: Partial<c.WeatherInput> = {}): c.WeatherInput => ({ observed_on: TODAY, observed_time: '14:00', house_id: null, temperature_c: 31.25, humidity_pct: 70, rain: 'none', notes: '', ...more })

describe('market prices', () => {
  it('keeps different things apart, shows no line from too little, and never uses a removed price', async () => {
    newDevice()
    const { actor, farmId } = await farmWithBirds(newId())
    const add = async (p: c.PriceInput) => { const id = newId(); await c.recordPrice(actor, id, p); return id }
    await add(price(40, 8_000)); await add(price(20, 9_000)); const wrong = await add(price(5, 90_000)); await add(price(5, 9_500)); await add(price(5, 10_000))
    await add(price(3, 7_000, { level: 'wholesale' })); await add(price(3, 9_900, { market: ' darajani ' })); await add(price(3, 12_000, { market: 'Mwanakwerekwe' })); await add(price(3, 400, { unit: 'egg' }))
    const rows = async () => priceSeries((await loadFarm(farmId)).prices)
    expect((await rows()).map((s) => s.rows.length).sort()).toEqual([1, 1, 1, 6])
    await c.voidPrice(actor, wrong, 'one zero too many')
    const eggs = (await rows()).find((s) => s.rows.length === 5)!
    expect(eggs.latest.price_tzs).toBe(9_900)
    expect(priceTrend(eggs.rows, 7, TODAY)).toEqual({ ok: false, days: 2 })
    // Days 20, 5 (middle of 9,500 and 10,000) and 3.
    expect(priceTrend(eggs.rows, 30, TODAY)).toMatchObject({ ok: true, change: 900, percent: 10, count: 4, points: [{ value: 9_000 }, { value: 9_750 }, { value: 9_900 }] })
    expect(priceTrend(eggs.rows, 90, TODAY)).toMatchObject({ ok: true, change: 1_900 })
    expect(isOld(eggs.rows[0]!, TODAY)).toBe(false)
    expect(isOld({ ...eggs.latest, observed_on: day(-14) }, TODAY)).toBe(true)
    const report = buildReport(await loadFarm(farmId), { id: 'market', from: day(-90), to: TODAY }, translator('en'))
    expect(report.sections[0]!.rows).toHaveLength(8)
    expect(report.sections[0]!.notes![0]).toContain('not official')
  })
  it('refuses the future, a zero price and hearsay without a name; a check is final', async () => {
    newDevice()
    const { actor, farmId } = await farmWithBirds(newId())
    const id = newId()
    await expect(c.recordPrice(actor, id, price(-1, 9_000))).rejects.toMatchObject({ code: 'future_date' })
    await expect(c.recordPrice(actor, id, price(0, 0))).rejects.toMatchObject({ values: { detail: 'amount_required' } })
    await expect(c.recordPrice(actor, id, price(0, 9_000, { source_kind: 'told' }))).rejects.toMatchObject({ values: { detail: 'price_source' } })
    await expect(c.recordPrice(actor, id, price(0, 9_000, { product: 'other' }))).rejects.toMatchObject({ values: { detail: 'price_detail' } })
    await c.recordPrice(actor, id, price(0, 9_000)); await c.recordPrice(actor, id, price(0, 9_000))
    await c.checkPrice(actor, id)
    await expect(c.checkPrice(actor, id)).rejects.toMatchObject({ code: 'price_is_final' })
    await c.recordWeather(actor, newId(), reading())
    await expect(c.recordWeather(actor, newId(), reading({ temperature_c: null, humidity_pct: null, rain: null }))).rejects.toMatchObject({ values: { detail: 'weather_empty' } })
    expect((await db.weather_observations.toArray())[0]!.temperature_c).toBe(31.3)
    const file = await exportBackup(farmId), rows = await db.price_observations.toArray()
    newDevice()
    await importBackup(file)
    expect(await db.price_observations.toArray()).toEqual(rows)
    expect(await db.weather_observations.count()).toBe(1)
  })
})

describe('prices and readings on the server', () => {
  useFreshServer()
  it('only the owner checks, workers see no prices, facts never change, older apps are not sent them', async () => {
    const s = await twoPhones()
    const house = async (g: 'layers' | 'broiler') => (await batchOf(s.farmId, g)).house_id
    const id = newId(), second = newId()
    await on(s.a, async () => {
      await c.saveMember(s.actor, null, { phone: '+255777000002', display_name: 'W', role: 'worker', house_ids: [await house('layers')], active: true })
      await c.saveMember(s.actor, null, { phone: '+255777000003', display_name: 'M', role: 'manager', house_ids: [], active: true })
      for (const x of [id, second]) await c.recordPrice(s.actor, x, price(1, 9_000))
      await c.recordWeather(s.actor, newId(), reading()); await c.recordWeather(s.actor, newId(), reading({ house_id: await house('broiler'), rain: null }))
      await syncOnce(s.remote); await c.checkPrice(s.actor, id); await syncOnce(s.remote)
      expect(await db.ops.count()).toBe(0)
      expect(await db.price_observations.get(id)).toMatchObject({ status: 'checked', version: 2 })
    })
    const layers = await on(s.a, () => house('layers')), broiler = await on(s.a, () => house('broiler'))
    const push = async (r: typeof s.remote, m: object) => (await r.rpc<{ status: string; error: string | null }[]>('push_ops', { p_farm_id: s.farmId, p_ops: [{ id: newId(), mutations: [m] }] }))[0]!
    newDevice()
    const manager = person(3), managers = pgRemote(server, manager)
    await syncOnce(managers)
    const row = (await db.price_observations.get(second))!
    const update = (changes: object) => push(managers, { table: 'price_observations', type: 'update', base_version: row.version, record: { ...row, ...changes } })
    expect(await update({ status: 'checked', checked_by: manager.sub, checked_on: TODAY })).toMatchObject({ error: 'price_check_owner' })
    expect(await update({ price_tzs: 1 })).toMatchObject({ error: 'price_is_final' })
    expect(await push(managers, { table: 'price_observations', type: 'insert', record: { ...row, id: newId(), status: 'checked', checked_by: manager.sub, checked_on: TODAY } })).toMatchObject({ error: 'price_is_final' })
    expect(await update({ status: 'void', void_reason: 'wrong market' })).toMatchObject({ status: 'applied' })
    newDevice()
    const worker = person(2), workers = pgRemote(server, worker)
    await syncOnce(workers)
    expect(await db.price_observations.count()).toBe(0)
    // Outdoors, but not the reading from a house that is not theirs.
    const [mine] = await db.weather_observations.toArray()
    expect([await db.weather_observations.count(), mine!.house_id]).toEqual([1, null])
    const add = (h: string) => push(workers, { table: 'weather_observations', type: 'insert', record: { ...mine, id: newId(), house_id: h, rain: null } })
    expect((await add(layers)).status).toBe('applied')
    expect((await add(broiler)).status).toBe('rejected')
    expect((await push(workers, { table: 'price_observations', type: 'insert', record: { ...row, id: newId() } })).status).toBe('rejected')
    const tables = async (p_schema: number) => (await s.remote.rpc<{ changes: { table: string }[] }>('pull_changes', { p_farm_id: s.farmId, p_since: 0, p_schema })).changes.map((x) => x.table)
    expect(await tables(7)).not.toEqual(expect.arrayContaining(['price_observations']))
    expect(await tables(7)).not.toEqual(expect.arrayContaining(['weather_observations']))
    expect(await tables(8)).toEqual(expect.arrayContaining(['price_observations', 'weather_observations']))
  })
  it('a phone on 0.7 keeps its records and fetches everything again', async () => {
    const source = newDevice()
    const { farmId } = await farmWithBirds(newId())
    const name = `test-upgrade-${newId()}`, old = new Dexie(name)
    old.version(7).stores(Object.fromEntries(source.tables.filter((t) => !['price_observations', 'weather_observations'].includes(t.name)).map((t) => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map((i) => i.src)].join(', ')])))
    for (const t of old.tables) await t.bulkPut(await source.table(t.name).toArray())
    await old.table('kv').put({ key: `cursor:${farmId}`, value: 9 })
    old.close()
    useDatabase(openDb(name))
    expect(await db.ops.count()).toBeGreaterThan(0)
    expect(await db.kv.get(`cursor:${farmId}`)).toBeUndefined()
  })
})

const at = (iso: string, t: number, rain: { one?: number; six?: number } = {}, humidity = 70) => ({ time: iso, data: { instant: { details: { air_temperature: t, relative_humidity: humidity } }, ...(rain.one !== undefined && { next_1_hours: { details: { precipitation_amount: rain.one } } }), ...(rain.six !== undefined && { next_6_hours: { details: { precipitation_amount: rain.six } } }) } })
const answer = (timeseries: object[]) => ({ type: 'Feature', properties: { meta: { updated_at: '2026-03-10T05:00:00Z' }, timeseries } })
const NOW = new Date('2026-03-10T06:30:00Z'), ZONE = 'Africa/Dar_es_Salaam'
const SERIES = answer([
  at('2026-03-10T07:00:00Z', 29, { one: 1, six: 5 }), at('2026-03-10T08:00:00Z', 31.6, { one: 0.5, six: 9 }), at('2026-03-10T09:00:00Z', 31, { six: 2 }), at('2026-03-10T15:00:00Z', 28, { six: 0 }),
  // 21:00 UTC is already the next day in Zanzibar.
  at('2026-03-10T21:00:00Z', 26, { six: 3 }, 91), at('2026-03-11T03:00:00Z', 25.4, { six: 0 }), at('2026-03-11T09:00:00Z', 32.5, { six: 0 }), at('2026-03-11T15:00:00Z', 29, { six: 1.2 }),
  at('2026-03-11T21:00:00Z', 26, {}),
])
describe('forecast', () => {
  afterEach(() => vi.restoreAllMocks())
  it('adds up days in Zanzibar time, counts rain once, and leaves out a day that is cut off', () => {
    expect(readForecast(SERIES, NOW, ZONE)).toEqual({ updatedAt: '2026-03-10T05:00:00Z', days: [{ date: '2026-03-10', low: 28, high: 32, humidity: 70, rain: 3.5 }, { date: '2026-03-11', low: 25, high: 33, humidity: 91, rain: 4.2 }] })
    expect(() => readForecast({ properties: {} }, NOW, ZONE)).toThrow()
    expect(() => readForecast(answer([{ time: '2026-03-10T07:00:00Z', data: { instant: { details: {} } } }]), NOW, ZONE)).toThrow()
  })
  it('asks nobody without a chosen place, waits as told, and keeps the last forecast when a request fails', async () => {
    newDevice()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let reply: () => Response = () => new Response(JSON.stringify(SERIES), { headers: { expires: new Date(NOW.getTime() + 3_600_000).toUTCString() } })
    const calls: [string, RequestInit | undefined][] = []
    const get = (async (url: string, init?: RequestInit) => { calls.push([url, init]); return reply() }) as unknown as typeof fetch
    const ask = (minutes: number) => refreshForecast('f', ZONE, new Date(NOW.getTime() + minutes * 60_000), get)
    await ask(0)
    expect(calls).toHaveLength(0)
    await choosePlace('f', { lat: -6.164567, lon: 39.198765 })
    await Promise.all([ask(0), ask(0)])
    expect(calls).toHaveLength(1)
    // Rounded, and no custom header, which their service does not accept from browsers.
    expect(calls[0]![0]).toMatch(/\?lat=-6\.16&lon=39\.2$/)
    expect(calls[0]![1]!.headers).toBeUndefined()
    await ask(59)
    expect(calls).toHaveLength(1)
    reply = () => new Response('', { status: 429 })
    await ask(70)
    expect(await savedForecast('f')).toMatchObject({ failed: true, fetchedAt: NOW.getTime(), forecast: { days: [{ high: 32 }, { high: 33 }] } })
    await ask(100)
    expect(calls).toHaveLength(2)
    reply = () => { throw new TypeError('offline') }
    await ask(131); await ask(133)
    expect(calls).toHaveLength(4)
  })
})

it('the one-paste trial file holds exactly the migrations, and builds the database once', async () => {
  const text = readFileSync(join(import.meta.dirname, '../../supabase/setup-all.sql'), 'utf8')
  expect(text, 'run: npm run trial:sql').toBe(trialSql())
  const fresh = new PGlite()
  await fresh.exec(readFileSync(join(import.meta.dirname, '../../supabase/dev/bootstrap.sql'), 'utf8'))
  await fresh.exec(text)
  expect((await fresh.query(`select count(*)::int n from pg_policies where schemaname = 'public' and tablename = 'price_observations'`)).rows).toEqual([{ n: 3 }])
  await expect(fresh.exec(text)).rejects.toThrow('already exist')
  await fresh.close()
})
