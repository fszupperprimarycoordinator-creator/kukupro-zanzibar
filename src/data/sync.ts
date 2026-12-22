import type { Table } from 'dexie'
import { db, kvGet, kvSet, type Mutation, type Operation } from './db'
import { RemoteError, remote as configured, type Access, type PullPage, type PushResult, type Remote, type Session } from './remote'
import { AppError } from '../domain/errors'
import { TABLES, type Row, type TableName } from '../domain/schemas'

type AnyRow = Row<TableName>
const table = (t: TableName) => db[t] as unknown as Table<AnyRow, string>
const clean = (r: AnyRow): AnyRow => {
  const { server_seq: _s, received_at: _r, ...rest } = r as AnyRow & { server_seq?: number; received_at?: string }
  return rest as AnyRow
}
const PUSH_SIZE = 25
/** Tells the server which tables this app can store. Raise it together with the database version. */
const SCHEMA = 8

// ---------------------------------------------------------------- queue rules

/** Records that later operations must not build on while an operation is unresolved. */
class Blocked {
  /** Anything pointing at these waits. */
  private readonly refs = new Set<string>()
  /** Only further edits of these wait. */
  private readonly edits = new Set<string>()
  add(op: Operation): void {
    // A plain edit (say, a batch note) must not hold up new events for that
    // record: a death still gets through while a note is in conflict.
    const createsSomething = op.mutations.some((m) => m.type === 'insert')
    for (const m of op.mutations) {
      this.edits.add(m.record.id)
      if (createsSomething && !(m.table === 'farms' && m.type === 'update')) this.refs.add(m.record.id)
    }
  }
  holds(op: Operation): boolean {
    return op.mutations.some((m) => (m.type === 'update' && this.edits.has(m.record.id))
      || Object.values(m.record).some((v) => typeof v === 'string' && this.refs.has(v)))
  }
}

/**
 * The next operations that may be sent, in order. Anything that builds on a
 * conflicted or rejected operation waits behind it; and an edit waits until an
 * earlier edit of the same record is confirmed, because it needs the version
 * number that confirmation returns.
 */
export function nextBatch(ops: readonly Operation[], limit = PUSH_SIZE): Operation[] {
  const blocked = new Blocked()
  const inBatch = new Set<string>()
  const out: Operation[] = []
  for (const op of ops) {
    const waits = op.status !== 'pending' || blocked.holds(op) || op.mutations.some((m) => m.type === 'update' && inBatch.has(m.record.id))
    if (waits) { blocked.add(op); continue }
    out.push(op)
    for (const m of op.mutations) inBatch.add(m.record.id)
    if (out.length >= limit) break
  }
  return out
}

// ---------------------------------------------------------------- push and pull

async function push(remote: Remote, farmId: string): Promise<void> {
  for (;;) {
    const batch = nextBatch(await db.ops.where('farm_id').equals(farmId).sortBy('seq'))
    if (batch.length === 0) return
    const results = await remote.rpc<PushResult[]>('push_ops', {
      p_farm_id: farmId,
      p_ops: batch.map((op) => ({ id: op.id, mutations: op.mutations.map(({ before: _b, ...m }) => m) })),
    })
    await db.transaction('rw', db.tables, async () => {
      for (const r of results) {
        const op = await db.ops.where('id').equals(r.op_id).first()
        if (!op) continue
        if (r.status === 'applied' || r.status === 'duplicate') {
          await db.ops.delete(op.seq!)
          await acknowledge(farmId, op, r)
        } else {
          const server = r.server ? { table: r.server.table, record: clean(r.server.record) } : null
          await db.ops.update(op.seq!, { status: r.status, error: r.error, server })
        }
      }
    })
  }
}

/** Takes over server versions, both on the stored rows and on edits still waiting in the queue. */
async function acknowledge(farmId: string, sent: Operation, r: PushResult): Promise<void> {
  const waiting = await db.ops.where('farm_id').equals(farmId).toArray()
  for (const { table: t, record } of r.records) {
    const fresh = clean(record)
    const base = sent.mutations.find((m) => m.record.id === fresh.id)?.base_version ?? 0
    let pendingEdit = false
    for (const op of waiting) {
      let changed = false
      for (const m of op.mutations) {
        if (m.type !== 'update' || m.record.id !== fresh.id) continue
        pendingEdit = true
        // Only step from the exact version this edit was built on. If someone else
        // has edited since, leave it: the server will then report a conflict.
        if (m.base_version === base && fresh.version === base + 1) { m.base_version = fresh.version; m.record.version = fresh.version; changed = true }
      }
      if (changed) await db.ops.update(op.seq!, { mutations: op.mutations })
    }
    if (pendingEdit) { if (fresh.version === base + 1) await table(t).update(fresh.id, { version: fresh.version } as never) }
    else await table(t).put(fresh)
  }
}

async function pull(remote: Remote, farmId: string): Promise<void> {
  const key = `cursor:${farmId}`
  for (;;) {
    const page = await remote.rpc<PullPage>('pull_changes', { p_farm_id: farmId, p_since: (await kvGet<number>(key)) ?? 0, p_schema: SCHEMA })
    await db.transaction('rw', db.tables, async () => {
      const waiting = await db.ops.where('farm_id').equals(farmId).toArray()
      for (const change of page.changes) {
        const record = clean(change.record)
        // Removed by someone: the copy on this phone goes too.
        if (change.table === 'documents' && 'status' in record && record.status === 'void') await db.files.where('id').equals(record.id).and((f) => f.state !== 'delete').delete()
        const holders = waiting.filter((op) => op.mutations.some((m) => m.type === 'update' && m.record.id === record.id))
        if (holders.length === 0) { await table(change.table).put(record); continue }
        // Never overwrite an unsent local edit; keep the newest server copy for the conflict screen.
        for (const op of holders) if (op.status === 'conflict' && op.server?.record.id === record.id) await db.ops.update(op.seq!, { server: { table: change.table, record } })
      }
      await kvSet(key, page.cursor)
    })
    if (!page.more) return
  }
}

// ---------------------------------------------------------------- photos and documents

const pathOf = (f: { farm_id: string; id: string }) => `${f.farm_id}/${f.id}`
const refused = (e: unknown): e is RemoteError => e instanceof RemoteError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)
/** Sends files after all records, so a large photo never holds up a death or a sale. */
async function syncFiles(remote: Remote, farmId: string): Promise<void> {
  const ids = await db.files.where('state').anyOf('upload', 'delete').primaryKeys()
  for (const id of ids) {
    const [f, doc] = [await db.files.get(id), await db.documents.get(id)]
    if (!f || f.farm_id !== farmId || !doc) continue
    // The server only takes or removes a file once it has the matching record.
    const waiting = (await db.ops.where('farm_id').equals(farmId).toArray()).some((op) => op.mutations.some((m) => m.record.id === id))
    if (waiting) continue
    if (f.state === 'delete') {
      try { await remote.remove(pathOf(f)) } catch (e) { if (!refused(e)) throw e }
      await db.files.delete(id)
    } else if (f.data && doc.status === 'active') {
      let state: 'ready' | 'failed' = 'ready'
      // "Duplicate" means an earlier attempt arrived but its reply was lost.
      try { await remote.upload(pathOf(f), f.data, f.mime) } catch (e) { if (!refused(e)) throw e; if (!/duplicate|already exists/i.test(e.message)) state = 'failed' }
      await db.files.where('id').equals(id).and((x) => x.state === 'upload').modify({ state })
    }
  }
}
/** Files are not downloaded with the records, only when someone opens one, to save mobile data. */
export async function fetchFile(farmId: string, id: string, remote: Remote | null = configured): Promise<void> {
  if (await db.files.get(id)) return
  const doc = await db.documents.get(id)
  if (!remote || !doc || doc.status !== 'active') throw new AppError('file_missing')
  let data: ArrayBuffer
  try { data = await remote.download(pathOf({ farm_id: farmId, id })) } catch (e) { throw new AppError(refused(e) ? 'file_missing' : 'file_offline') }
  await db.files.put({ id, farm_id: farmId, mime: doc.mime, data, state: 'ready' })
}
export async function retryFile(id: string): Promise<void> {
  await db.files.update(id, { state: 'upload' })
  requestSync()
}

export type AccessMap = Record<string, Access>
async function refreshAccess(remote: Remote): Promise<AccessMap> {
  await remote.rpc('claim_memberships', {})
  const next: AccessMap = Object.fromEntries((await remote.rpc<Access[]>('my_farms', {})).map((a) => [a.farm_id, a]))
  const previous = (await kvGet<AccessMap>('access')) ?? {}
  for (const [farmId, old] of Object.entries(previous)) {
    const now = next[farmId]
    const same = now && now.role === old.role && JSON.stringify([...now.house_ids].sort()) === JSON.stringify([...old.house_ids].sort())
    // Permissions changed: drop the local copy and fetch only what is now allowed.
    if (!same) await forgetFarm(farmId)
  }
  await kvSet('access', next)
  return next
}
/** Signs out and removes cloud farms from this device. Refuses while anything has not been sent. */
export async function signOutAndClear(): Promise<void> {
  const access = (await kvGet<AccessMap>('access')) ?? {}
  for (const id of Object.keys(access)) if (await db.ops.where('farm_id').equals(id).count() || await db.files.where('farm_id').equals(id).and((f) => f.state !== 'ready').count()) throw new AppError('unsent_changes')
  for (const id of Object.keys(access)) await forgetFarm(id)
  await db.kv.bulkDelete(['session', 'access', 'farm'])
}
/** Removes a farm's synced rows from this device. Unsent work is kept in the queue and marked. */
async function forgetFarm(farmId: string): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const t of TABLES) await table(t).where('farm_id').equals(farmId).delete()
    await db.kv.delete(`weather:${farmId}`)
    // A photo that was never sent is kept with its unsent record.
    await db.files.where('farm_id').equals(farmId).and((f) => f.state !== 'upload').delete()
    await db.ops.where('farm_id').equals(farmId).modify({ status: 'rejected', error: 'access_changed' })
    await db.kv.delete(`cursor:${farmId}`)
  })
}

export async function syncOnce(remote: Remote): Promise<void> {
  let access = await refreshAccess(remote)
  const local = (await db.farms.toArray()).filter((f) => !f.is_demo && f.version === 0)
  for (const farm of local) await push(remote, farm.id)
  if (local.length) access = await refreshAccess(remote)
  for (const farmId of Object.keys(access)) {
    await push(remote, farmId)
    await pull(remote, farmId)
  }
  for (const farmId of Object.keys(access)) await syncFiles(remote, farmId)
}

// ---------------------------------------------------------------- resolving problems

export interface FieldDifference { field: string; mine: unknown; theirs: unknown; original: unknown }
const META = new Set(['version', 'updated_at', 'updated_by', 'created_at', 'created_by', 'id', 'farm_id'])
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function conflicting(op: Operation): Mutation | undefined {
  return op.mutations.find((m) => m.record.id === op.server?.record.id)
}
export function differences(op: Operation): FieldDifference[] {
  const m = conflicting(op)
  if (!m?.before || !op.server) return []
  const [mine, theirs, original] = [m.record, op.server.record, m.before] as unknown as Record<string, unknown>[]
  return Object.keys(mine!).filter((k) => !META.has(k) && (!same(mine![k], original![k]) || !same(theirs![k], original![k])) && !same(mine![k], theirs![k]))
    .map((field) => ({ field, mine: mine![field], theirs: theirs![field], original: original![field] }))
}
/** Re-applies only the fields this device changed on top of the other person's version. */
export async function keepMine(seq: number): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    const op = await db.ops.get(seq)
    const m = op && conflicting(op)
    if (!op?.server || !m?.before) return
    const mine = m.record as unknown as Record<string, unknown>
    const before = m.before as unknown as Record<string, unknown>
    const changed = Object.fromEntries(Object.entries(mine).filter(([k, v]) => !META.has(k) && !same(v, before[k])))
    const oldBase = m.base_version
    const version = op.server.record.version
    m.before = op.server.record
    m.record = { ...op.server.record, ...changed } as AnyRow
    m.base_version = version
    await db.ops.update(seq, { mutations: op.mutations, status: 'pending', error: null, server: null })
    let latest = m.record
    // Later edits of the same record were made on top of this one: rebase them too.
    for (const later of (await db.ops.where('farm_id').equals(op.farm_id).sortBy('seq')).filter((o) => o.seq! > seq)) {
      const lm = later.mutations.find((x) => x.type === 'update' && x.record.id === m.record.id)
      if (!lm?.before || lm.base_version !== oldBase) continue
      const b = lm.before as unknown as Record<string, unknown>
      const own = Object.fromEntries(Object.entries(lm.record).filter(([k, v]) => !META.has(k) && !same(v, b[k])))
      lm.before = latest
      lm.record = latest = { ...latest, ...own } as AnyRow
      lm.base_version = version
      await db.ops.update(later.seq!, { mutations: later.mutations })
    }
    await table(m.table).put(latest)
  })
}
/** The operation and every later one that builds on it. */
export async function withDependents(seq: number): Promise<Operation[]> {
  const first = await db.ops.get(seq)
  if (!first) return []
  const blocked = new Blocked()
  blocked.add(first)
  const out = [first]
  for (const op of (await db.ops.where('farm_id').equals(first.farm_id).sortBy('seq')).filter((o) => o.seq! > seq)) {
    if (blocked.holds(op)) { out.push(op); blocked.add(op) }
  }
  return out
}
/** Gives up on an operation (and what builds on it) and restores the server's version. */
export async function discard(seq: number): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const op of (await withDependents(seq)).reverse()) {
      for (const m of [...op.mutations].reverse()) {
        if (m.type === 'insert') { await table(m.table).delete(m.record.id); if (m.table === 'documents') await db.files.delete(m.record.id) }
        else if (m.before && op.error !== 'access_changed') await table(m.table).put(op.server?.record.id === m.record.id ? op.server.record : m.before)
      }
      await db.ops.delete(op.seq!)
      // The server may hold newer copies that were skipped while this edit was waiting.
      await kvSet(`cursor:${op.farm_id}`, 0)
    }
  })
}
export async function retry(seq: number): Promise<void> {
  await db.ops.update(seq, { status: 'pending', error: null })
  requestSync()
}

// ---------------------------------------------------------------- background runner

export interface SyncState { running: boolean; online: boolean; failed: string | null; lastSuccess: number | null }
let state: SyncState = { running: false, online: typeof navigator === 'undefined' ? true : navigator.onLine, failed: null, lastSuccess: null }
const listeners = new Set<() => void>()
const setState = (s: Partial<SyncState>) => { state = { ...state, ...s }; listeners.forEach((l) => l()) }
export const syncStore = { get: () => state, subscribe: (l: () => void) => { listeners.add(l); return () => void listeners.delete(l) } }

let timer: ReturnType<typeof setTimeout> | undefined
let failures = 0
let again = false
export function requestSync(delay = 0): void {
  if (!configured) return
  clearTimeout(timer)
  timer = setTimeout(() => void run(), delay)
}
/** Waits a little for another window that is syncing, but not for ever: that window may be paused. Server-side operation ids make an overlap harmless. */
async function oneWindowAtATime(work: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return work()
  let started = false
  try {
    await navigator.locks.request('kukupro-sync', { signal: AbortSignal.timeout(10_000) }, () => { started = true; return work() })
  } catch (e) {
    if (started) throw e
    await work()
  }
}
async function run(): Promise<void> {
  if (!configured) return
  if (state.running) { again = true; return }
  if (!(await kvGet<Session>('session')) || !navigator.onLine) return
  setState({ running: true })
  try {
    await oneWindowAtATime(() => syncOnce(configured!))
    failures = 0
    setState({ running: false, failed: null, lastSuccess: Date.now() })
    if (again) { again = false; requestSync(200) }
  } catch (e) {
    failures++
    const signedOut = e instanceof RemoteError && e.status === 401
    setState({ running: false, failed: signedOut ? 'session_expired' : 'unreachable' })
    // A hidden window tries again when it is shown.
    if (!signedOut && !document.hidden) requestSync(Math.min(300_000, 5_000 * 2 ** (failures - 1)) * (0.75 + Math.random() / 2))
  }
}
/** Sync runs while the app is open: on start, when back online, on return to the app, and every minute. */
export function startSync(): void {
  if (!configured) {
    window.addEventListener('online', () => setState({ online: true }))
    window.addEventListener('offline', () => setState({ online: false }))
    return
  }
  window.addEventListener('online', () => { setState({ online: true }); failures = 0; requestSync() })
  window.addEventListener('offline', () => setState({ online: false }))
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') requestSync() })
  setInterval(() => { if (failures === 0 && !document.hidden) requestSync() }, 60_000)
  db.ops.hook('creating', () => { requestSync(800) })
  requestSync()
}
