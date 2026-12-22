import Dexie, { type EntityTable, type Table } from 'dexie'
import { AppError } from '../domain/errors'
import { EDITABLE, SCHEMAS, type Row, type TableName } from '../domain/schemas'

export interface Mutation {
  table: TableName
  type: 'insert' | 'update'
  record: Row<TableName>
  /** Server version this edit was made against (updates only). */
  base_version?: number
  /** Local copy before the edit. Never sent; used to show conflicts and undo. */
  before?: Row<TableName>
}
/** One user action. Applied completely or not at all, on the device and on the server. */
export interface Operation {
  seq?: number
  id: string
  farm_id: string
  label: string
  created_at: string
  mutations: Mutation[]
  status: 'pending' | 'conflict' | 'rejected'
  error: string | null
  server: { table: TableName; record: Row<TableName> } | null
}

/** The bytes of a photo or PDF, kept apart from its record so lists stay fast. */
export interface StoredFile {
  id: string; farm_id: string; mime: string
  data: ArrayBuffer | null
  /** upload: still to send. delete: to be removed from the server. failed: the server refused it. */
  state: 'upload' | 'ready' | 'delete' | 'failed'
}
type Tables = { [T in TableName]: Table<Row<T>, string> }
export type KukuDb = Dexie & Tables & { ops: Table<Operation, number>; files: Table<StoredFile, string>; kv: EntityTable<{ key: string; value: unknown }, 'key'> }

export function openDb(name = 'kukupro'): KukuDb {
  const db = new Dexie(name) as KukuDb
  const stores: Record<string, string> = { ops: '++seq, &id, farm_id, status', kv: 'key' }
  // Released versions are never changed: phones upgrade step by step from whichever they have.
  for (const t of ['farms', 'farm_memberships', 'houses', 'flock_batches', 'egg_production_logs', 'inventory_items', 'buyers', 'sales', 'expenses', 'budget_versions', 'budget_line_items', 'audit_events']) stores[t] = 'id, farm_id'
  db.version(1).stores({
    ...stores,
    daily_flock_logs: 'id, farm_id, [batch_id+log_date]',
    bird_movements: 'id, farm_id, batch_id, sale_id',
    inventory_movements: 'id, farm_id, item_id, sale_id',
    sale_items: 'id, farm_id, sale_id',
    payments: 'id, farm_id, sale_id, expense_id',
  })
  db.version(2).stores({
    treatment_records: 'id, farm_id, batch_id', health_events: 'id, farm_id, batch_id', vaccination_events: 'id, farm_id, batch_id',
  }).upgrade(async (tx) => {
    await tx.table('farms').toCollection().modify((f) => { f.withdrawal_policy ??= 'block' })
    await tx.table('sales').toCollection().modify((s) => { s.withdrawal_note ??= '' })
    await tx.table('inventory_movements').toCollection().modify((m) => { m.treatment_id ??= null })
    // Fetch everything once more: the older app had nowhere to put health records.
    await tx.table('kv').where('key').startsWith('cursor:').delete()
  })
  db.version(3).stores({ weight_samples: 'id, farm_id, batch_id', breed_profiles: 'id, farm_id' }).upgrade(async (tx) => {
    await tx.table('flock_batches').toCollection().modify((b) => { b.growth_profile_id ??= null })
    await tx.table('kv').where('key').startsWith('cursor:').delete()
  })
  db.version(4).stores({ suppliers: 'id, farm_id', purchase_orders: 'id, farm_id' }).upgrade(async (tx) => {
    await tx.table('expenses').toCollection().modify((e) => { e.supplier_id ??= null; e.order_id ??= null; e.due_date ??= null })
    await tx.table('inventory_movements').toCollection().modify((m) => { m.order_id ??= null; m.order_line_id ??= null })
    await tx.table('kv').where('key').startsWith('cursor:').delete()
  })
  db.version(5).stores({ tasks: 'id, farm_id', task_events: 'id, farm_id, task_id', documents: 'id, farm_id', files: 'id, farm_id, state' }).upgrade(async (tx) => {
    await tx.table('payments').toCollection().modify((p) => { p.order_id ??= null })
    await tx.table('kv').where('key').startsWith('cursor:').delete()
  })
  db.version(6).stores({ egg_weight_samples: 'id, farm_id, batch_id' }).upgrade((tx) => tx.table('kv').where('key').startsWith('cursor:').delete())
  db.version(7).stores({ site_layouts: 'id, farm_id' }).upgrade((tx) => tx.table('kv').where('key').startsWith('cursor:').delete())
  db.version(8).stores({ price_observations: 'id, farm_id', weather_observations: 'id, farm_id' }).upgrade((tx) => tx.table('kv').where('key').startsWith('cursor:').delete())
  return db
}
export let db = openDb()
/** Tests simulate several devices by swapping the active database. */
export function useDatabase(next: KukuDb): void { db = next }

export const newId = (): string => crypto.randomUUID()

export interface Actor { userId: string; farmId: string }
type Server = 'id' | 'farm_id' | 'created_at' | 'updated_at' | 'created_by' | 'updated_by' | 'version'
export type Fields<T extends TableName> = Omit<Row<T>, Server>

function validate<T extends TableName>(table: T, record: Row<T>): Row<T> {
  const parsed = SCHEMAS[table].safeParse(record)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new AppError('invalid_field', { field: `${table}.${issue.path.join('.')}`, detail: issue.message })
  }
  return parsed.data as Row<T>
}

/** Collects the writes of one user action, then saves them and queues them for sync. */
export class Work {
  readonly mutations: Mutation[] = []
  private readonly now = new Date().toISOString()
  constructor(readonly actor: Actor) {}

  insert<T extends TableName>(table: T, fields: Fields<T>, id: string = newId()): Row<T> {
    const record = validate(table, {
      ...fields, id, farm_id: this.actor.farmId, created_at: this.now, updated_at: this.now,
      created_by: this.actor.userId, updated_by: this.actor.userId, version: 0,
    } as unknown as Row<T>)
    this.mutations.push({ table, type: 'insert', record })
    return record
  }
  update<T extends TableName>(table: T, before: Row<T>, changes: Partial<Fields<T>>): Row<T> {
    if (!EDITABLE.has(table)) throw new AppError('append_only')
    const record = validate(table, { ...before, ...changes, updated_at: this.now, updated_by: this.actor.userId } as Row<T>)
    this.mutations.push({ table, type: 'update', record, before, base_version: before.version })
    return record
  }
  audit(action: string, table: TableName, recordId: string, reason: string, before: unknown, after: unknown): void {
    this.insert('audit_events', { action, table_name: table, record_id: recordId, reason, before: before ?? null, after: after ?? null })
  }
}

/**
 * Runs one user action in a single local transaction. `build` reads and checks
 * current data inside that transaction, so two quick taps cannot both pass a
 * balance check. Nothing is written if it throws.
 */
export async function perform<R>(actor: Actor, label: string, build: (w: Work) => Promise<R>): Promise<R> {
  return db.transaction('rw', db.tables, async () => {
    const work = new Work(actor)
    const result = await build(work)
    if (work.mutations.length === 0) return result
    for (const m of work.mutations) {
      const table = db[m.table] as Table
      if (m.type === 'insert') await table.add(m.record)
      else await table.put(m.record)
    }
    const farm = await db.farms.get(actor.farmId)
    // Fictional demo data must never reach a real server.
    if (!farm?.is_demo) {
      await db.ops.add({ id: newId(), farm_id: actor.farmId, label, created_at: new Date().toISOString(), mutations: work.mutations, status: 'pending', error: null, server: null })
    }
    return result
  })
}

/**
 * A window in the background may be paused by the phone at any moment. Paused in the middle of a read, it
 * makes every other window of the app wait for it, up to a minute at each save. So it lets go of the
 * database when it is hidden, and stops following what other windows save, until it is shown again.
 * Dexie does exactly this for pages kept by the Back button; these are the events it listens to.
 * Work still under way finishes first, and a later save opens the database again by itself.
 */
export function restWhileHidden(): void {
  let resting = false
  const update = () => {
    if (resting === document.hidden) return
    resting = document.hidden
    window.dispatchEvent(new PageTransitionEvent(resting ? 'pagehide' : 'pageshow', { persisted: true }))
  }
  document.addEventListener('visibilitychange', update)
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined
}
export async function kvSet(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value })
}
/** Identifies who is working on this device before anyone signs in. */
export async function localUserId(): Promise<string> {
  return db.transaction('rw', db.kv, async () => {
    const existing = await kvGet<string>('local_user')
    if (existing) return existing
    const id = newId()
    await kvSet('local_user', id)
    return id
  })
}
