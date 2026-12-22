import type { Table } from 'dexie'
import { z } from 'zod'
import { db, type Operation, type StoredFile } from './db'
import { AppError } from '../domain/errors'
import { SCHEMAS, TABLES, type Row, type TableName } from '../domain/schemas'

const FORMAT = 'kukupro-backup'
const toText = (data: ArrayBuffer): string => {
  const bytes = new Uint8Array(data)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const toBytes = (text: string): ArrayBuffer => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer
/** Photos and PDFs make the file much larger, so the user can leave them out. */
export async function exportBackup(farmId: string, withFiles = true): Promise<string> {
  const tables: Partial<Record<TableName, unknown[]>> = {}
  for (const t of TABLES) tables[t] = await (db[t] as unknown as Table).where('farm_id').equals(farmId).toArray()
  const ops = await db.ops.where('farm_id').equals(farmId).sortBy('seq')
  const files = withFiles ? (await db.files.where('farm_id').equals(farmId).toArray()).filter((f) => f.data).map((f) => ({ ...f, data: toText(f.data!) })) : []
  return JSON.stringify({ format: FORMAT, version: 1, exported_at: new Date().toISOString(), farm_id: farmId, tables, ops, files })
}

const file = z.object({
  format: z.literal(FORMAT), version: z.literal(1), farm_id: z.uuid(),
  tables: z.record(z.string(), z.array(z.unknown())), ops: z.array(z.unknown()),
  files: z.array(z.object({ id: z.uuid(), farm_id: z.uuid(), mime: z.enum(['image/jpeg', 'application/pdf']), data: z.base64(), state: z.enum(['upload', 'ready', 'failed']) })).default([]),
})
const operation = z.object({
  id: z.uuid(), farm_id: z.uuid(), label: z.string(), created_at: z.string(), status: z.enum(['pending', 'conflict', 'rejected']), error: z.string().nullable(),
  mutations: z.array(z.object({ table: z.enum(TABLES as [TableName, ...TableName[]]), type: z.enum(['insert', 'update']), record: z.looseObject({ id: z.uuid(), farm_id: z.uuid() }), base_version: z.number().optional(), before: z.unknown().optional() })),
  server: z.unknown().nullable(),
})
/** Restores a farm that is not on this device. Every row is checked first; one bad row rejects the whole file. */
export async function importBackup(text: string): Promise<string> {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new AppError('backup_invalid', { detail: 'not JSON' }) }
  const parsed = file.safeParse(raw)
  if (!parsed.success) throw new AppError('backup_invalid', { detail: 'format' })
  const { farm_id, tables } = parsed.data
  const rows: { table: TableName; rows: Row<TableName>[] }[] = []
  for (const t of TABLES) {
    const checked = z.array(SCHEMAS[t] as z.ZodType<Row<TableName>>).safeParse(tables[t] ?? [])
    if (!checked.success || checked.data.some((r) => r.farm_id !== farm_id)) throw new AppError('backup_invalid', { detail: t })
    rows.push({ table: t, rows: checked.data })
  }
  if (rows.find((r) => r.table === 'farms')!.rows.length !== 1) throw new AppError('backup_invalid', { detail: 'farms' })
  const ops = z.array(operation).safeParse(parsed.data.ops)
  if (!ops.success || ops.data.some((o) => o.farm_id !== farm_id)) throw new AppError('backup_invalid', { detail: 'ops' })
  const documents = new Set(rows.find((r) => r.table === 'documents')!.rows.map((d) => d.id))
  const files: StoredFile[] = parsed.data.files.map((f) => ({ ...f, data: toBytes(f.data) }))
  if (files.some((f) => f.farm_id !== farm_id || !documents.has(f.id))) throw new AppError('backup_invalid', { detail: 'files' })
  if (await db.farms.get(farm_id)) throw new AppError('farm_exists')
  await db.transaction('rw', db.tables, async () => {
    for (const r of rows) await (db[r.table] as unknown as Table).bulkPut(r.rows)
    await db.files.bulkPut(files)
    // Operation ids are kept, so anything the server already has is recognised as a duplicate.
    for (const o of ops.data) if (!(await db.ops.where('id').equals(o.id).first())) await db.ops.add(o as unknown as Operation)
  })
  return farm_id
}
