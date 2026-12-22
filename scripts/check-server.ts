// Checks a TRIAL server with the app's own sync code. Run: npm run check:server
// Needs only the public URL and key, and two test phone numbers with a fixed code (docs/DEPLOYMENT.md).
// It leaves a farm called "Server check" behind, because the server never deletes records.
import 'fake-indexeddb/auto'
import * as c from '../src/data/commands'
import { db, newId, openDb, useDatabase } from '../src/data/db'
import { httpRemote, RemoteError, type PullPage, type Session } from '../src/data/remote'
import { fetchFile, syncOnce } from '../src/data/sync'
import { today } from '../src/domain/dates'
import { liveBirds } from '../src/domain/flock'

const env = process.env
const url = (env.VITE_SUPABASE_URL ?? '').replace(/\/$/, ''), key = env.VITE_SUPABASE_ANON_KEY ?? ''
const phones = [env.CHECK_PHONE_1 ?? '', env.CHECK_PHONE_2 ?? ''].map((p) => (p && !p.startsWith('+') ? `+${p}` : p))
const code = env.CHECK_CODE ?? ''
const stop = (message: string): never => { console.error(message); process.exit(2) }
if (!url || !key || !phones[0] || !phones[1] || !code) stop('Set VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, CHECK_PHONE_1, CHECK_PHONE_2 and CHECK_CODE in .env.local first.')
if (phones[0] === phones[1]) stop('CHECK_PHONE_1 and CHECK_PHONE_2 must be different numbers.')
const claims = () => { try { return JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()) as { role?: string } } catch { return {} } }
if (key.startsWith('sb_secret_') || claims().role === 'service_role') stop('That is a SECRET key. Nothing was sent. Use the publishable (anon) key here, and never put the secret key in this project.')

const remote = httpRemote(url, key)
let step = 0
async function check(what: string, run: () => Promise<unknown>, hint: string): Promise<void> {
  step++
  try { await run(); console.log(`ok    ${step}. ${what}`) } catch (e) {
    const slow = e instanceof RemoteError && e.status === 429
    console.error(`FAIL  ${step}. ${what}\n      ${e instanceof RemoteError ? `HTTP ${e.status}: ` : ''}${e instanceof Error ? e.message : String(e)}\n      ${slow ? 'Too many requests. Wait a minute and run it again.' : hint}`)
    process.exit(1)
  }
}
const expect = (ok: boolean, message: string) => { if (!ok) throw new Error(message) }
async function refused(run: () => Promise<unknown>, what: string): Promise<void> {
  try { await run() } catch (e) { if (e instanceof RemoteError && e.status >= 400 && e.status < 500) return; throw e }
  throw new Error(`${what} was ALLOWED. Do not use this server.`)
}
const device = () => { const d = openDb(`check-${newId()}`); useDatabase(d); return d }
const signIn = async (phone: string): Promise<Session> => { await remote.requestCode(phone); return remote.verifyCode(phone, code) }
const synced = async () => {
  await syncOnce(remote)
  const [stuck] = await db.ops.toArray()
  expect(!stuck, `the server did not accept "${stuck?.label}": ${stuck?.error ?? stuck?.status}`)
}
const raw = (path: string, init: RequestInit = {}) => fetch(`${url}${path}`, { ...init, headers: { apikey: key, 'content-type': 'application/json', ...init.headers }, signal: AbortSignal.timeout(30_000) })

const MIGRATIONS = 'Run every file in supabase/migrations, in order.'
const owner1 = device()
let owner!: Session, worker!: Session, farmId = '', batchId = '', houseId = '', photo = ''
await check('the server answers, and browsers may call it', async () => {
  const r = await raw('/rest/v1/rpc/my_farms', { method: 'OPTIONS', headers: { origin: 'https://example.com', 'access-control-request-method': 'POST', 'access-control-request-headers': 'apikey,authorization,content-type' } })
  expect(r.ok && !!r.headers.get('access-control-allow-origin'), `HTTP ${r.status}`)
}, 'Check VITE_SUPABASE_URL, and that the project is not paused.')
await check('nobody can read anything without signing in', async () => {
  for (const name of ['my_farms', 'claim_memberships']) expect((await raw(`/rest/v1/rpc/${name}`, { method: 'POST', body: '{}' })).status >= 400, `${name} answered without sign-in`)
  const farms = await raw('/rest/v1/farms?select=id')
  expect(farms.status >= 400, 'the farms table answered without sign-in')
}, MIGRATIONS)
await check('sign in with the first test number', async () => { owner = await signIn(phones[0]!) }, 'Turn on the Phone provider, and add both numbers with their code as test numbers.')
await check('create a farm and send it', async () => {
  farmId = await c.createFarm(owner.user_id, {
    name: 'Server check', island: 'unguja', district: 'Check', tenure: 'owned', area_m2: null, construction_standard: 'standard', production_system: 'intensive', water_available: true, electricity_available: true, planned_start: today(),
    birds: { chotara: 0, kienyeji: 0, broiler: 100, layers: 100 }, houseNames: { chotara: 'H1', kienyeji: 'H2', broiler: 'H3', layers: 'H4' }, labels: { eggs: 'Eggs', feeds: ['Feed'], budget: 'Budget', bag: 'bag', tray: 'tray' },
  })
  const layers = (await db.flock_batches.toArray()).find((b) => b.production_group === 'layers')!
  ;[batchId, houseId] = [layers.id, layers.house_id]
  const a = { userId: owner.user_id, farmId }
  await c.recordArrival(a, { batchId, date: today(), received: 100, hatchDate: null, chickCost: 50_000, transportCost: 0, paid: true, method: 'cash' })
  await c.recordPrice(a, newId(), { observed_on: today(), product: 'eggs', detail: '', unit: 'tray', price_tzs: 1, level: 'retail', market: 'Server check', source_kind: 'seen', source: '', confidence: 'sure', notes: '' })
  await c.recordWeather(a, newId(), { observed_on: today(), observed_time: '06:00', house_id: null, temperature_c: 28.5, humidity_pct: null, rain: null, notes: '' })
  await c.recordEggWeight(a, { id: newId(), batchId, date: today(), eggs: 30, totalG: 1_800, scale: '', notes: '' })
  await synced()
}, MIGRATIONS)
await check('a record sent twice is counted once', async () => {
  const a = { userId: owner.user_id, farmId }
  await c.saveDailyLog(a, { id: newId(), batchId, date: today(), deaths: 1, suspectedCause: '', culls: 0, feeds: [], water: 'ok', waterLitres: null, eggs: null, observations: '', healthNote: '' })
  const [op] = await db.ops.toArray()
  const send = () => remote.rpc<{ status: string; error: string | null }[]>('push_ops', { p_farm_id: farmId, p_ops: [{ id: op!.id, mutations: op!.mutations.map(({ before: _b, ...m }) => m) }] })
  const [first, second] = [(await send())[0], (await send())[0]]
  expect(first?.status === 'applied' && second?.status === 'duplicate', `${first?.status} ${first?.error ?? ''}, then ${second?.status}`)
  await synced()
}, MIGRATIONS)
await check('a photo is stored, and sending it again is recognised', async () => {
  photo = newId()
  const data = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')
  const bytes = new Uint8Array(data).buffer
  await c.addDocument({ userId: owner.user_id, farmId }, photo, { title: 'Check photo', kind: 'other', doc_date: today(), expiry_date: null, notes: '' }, null, { data: bytes, mime: 'image/jpeg' })
  await synced()
  expect((await db.files.get(photo))?.state === 'ready', 'the file was refused')
  await db.files.update(photo, { state: 'upload' })
  await syncOnce(remote)
  expect((await db.files.get(photo))?.state === 'ready', 'the second attempt was not recognised as a duplicate')
}, 'Check that the bucket farm-files exists; migration 0007 creates it.')
await check('the photo is not public', async () => {
  for (const path of [`public/farm-files/${farmId}/${photo}`, `farm-files/${farmId}/${photo}`]) expect((await raw(`/storage/v1/object/${path}`)).status >= 400, 'the photo opened WITHOUT signing in')
}, 'In Storage, set the bucket farm-files to private.')
await check('a second phone gets the same farm and photo', async () => {
  const session = await db.kv.get('session')
  device()
  await db.kv.put(session!)
  await syncOnce(remote)
  const birds = liveBirds(await db.bird_movements.where('batch_id').equals(batchId).toArray())
  expect(birds === 99, `${birds} birds instead of 99`)
  expect(await db.egg_weight_samples.where('farm_id').equals(farmId).count() === 1, 'the egg weight is missing')
  await fetchFile(farmId, photo, remote)
}, MIGRATIONS)
await check('a login is renewed without a new code', async () => {
  await db.kv.update('session', { value: { ...(await db.kv.get('session'))!.value as Session, expires_at: 0 } })
  await remote.rpc('my_farms', {})
}, 'Check the session settings under Authentication.')

device()
await check('a stranger sees nothing', async () => {
  worker = await signIn(phones[1]!)
  await syncOnce(remote)
  expect(!(await db.farms.get(farmId)), 'the stranger received the farm')
  // Asking for someone else's farm gives an empty answer, or none.
  const page = await remote.rpc<PullPage>('pull_changes', { p_farm_id: farmId, p_since: 0, p_schema: 8 }).catch((e: unknown) => { if (e instanceof RemoteError && e.status < 500) return null; throw e })
  expect(!page?.changes.length, `the stranger could read ${page?.changes.length} records. Do not use this server.`)
  await refused(() => remote.download(`${farmId}/${photo}`), 'Opening a photo as a stranger')
  await refused(() => remote.upload(`${farmId}/${newId()}`, new ArrayBuffer(8), 'image/jpeg'), 'Uploading as a stranger')
}, MIGRATIONS)
const workerPhone = db
useDatabase(owner1)
await check('add the second number as a worker', async () => {
  await c.saveMember({ userId: owner.user_id, farmId }, null, { phone: phones[1]!, display_name: 'Check worker', role: 'worker', house_ids: [houseId], active: true })
  await synced()
}, MIGRATIONS)
useDatabase(workerPhone)
await check('the worker sees only their house, and no money', async () => {
  await syncOnce(remote)
  const batches = await db.flock_batches.where('farm_id').equals(farmId).toArray()
  expect(batches.length === 1 && batches[0]!.id === batchId, `${batches.length} flocks instead of 1`)
  for (const t of ['expenses', 'payments', 'budget_versions', 'price_observations'] as const) expect(await db.table(t).where('farm_id').equals(farmId).count() === 0, `the worker received ${t}`)
}, MIGRATIONS)
await check('the worker can record a death', async () => {
  await c.saveDailyLog({ userId: worker.user_id, farmId }, { id: newId(), batchId, date: today(), deaths: 1, suspectedCause: '', culls: 0, feeds: [], water: 'ok', waterLitres: null, eggs: null, observations: '', healthNote: '' })
  await synced()
}, MIGRATIONS)
useDatabase(owner1)
await check('a removed photo is gone from the server', async () => {
  await c.removeDocument({ userId: owner.user_id, farmId }, photo, 'check finished')
  await synced()
  // Supabase serves files through a cache that is cleared shortly after a delete. It must be gone soon, not at once.
  const until = Date.now() + 90_000
  for (;;) {
    try { await refused(() => remote.download(`${farmId}/${photo}`), 'Opening a removed photo, 90 seconds later,'); break } catch (e) { if (e instanceof RemoteError || Date.now() > until) throw e }
    await new Promise((r) => setTimeout(r, 2_000))
  }
}, 'Check the delete rule on storage.objects; migration 0007 creates it.')
console.log(`\nAll ${step} checks passed. The farm "Server check" stays on the server, so use a trial project, not your real one.`)
process.exit(0)
