import type { Table } from 'dexie'
import { z } from 'zod'
import { db, type Operation } from './db'
import { AppError } from '../domain/errors'
import { SCHEMAS, TABLES, type Row, type TableName } from '../domain/schemas'

const FORMAT = 'kukupro-backup'
export async function exportBackup(farmId: string): Promise<string> {
  const tables: Partial<Record<TableName, unknown[]>> = {}
  for (const t of TABLES) tables[t] = await (db[t] as unknown as Table).where('farm_id').equals(farmId).toArray()
  const ops = await db.ops.where('farm_id').equals(farmId).sortBy('seq')
  return JSON.stringify({ format: FORMAT, version: 1, exported_at: new Date().toISOString(), farm_id: farmId, tables, ops })
}

const file = z.object({
  format: z.literal(FORMAT), version: z.literal(1), farm_id: z.uuid(),
  tables: z.record(z.string(), z.array(z.unknown())), ops: z.array(z.unknown()),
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
  if (await db.farms.get(farm_id)) throw new AppError('farm_exists')
  await db.transaction('rw', db.tables, async () => {
    for (const r of rows) await (db[r.table] as unknown as Table).bulkPut(r.rows)
    // Operation ids are kept, so anything the server already has is recognised as a duplicate.
    for (const o of ops.data) if (!(await db.ops.where('id').equals(o.id).first())) await db.ops.add(o as unknown as Operation)
  })
  return farm_id
}
