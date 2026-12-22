import { afterEach, beforeAll, beforeEach } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createDatabase } from '../server/pg'
import { farmWithBirds, newDevice, pgRemote } from './helpers'
import { db, newId, useDatabase, type KukuDb } from '../src/data/db'
import { syncOnce } from '../src/data/sync'
import { liveBirds } from '../src/domain/flock'

export let server: PGlite
let snapshot: File | Blob
/** A fresh, fully migrated server for every test, cloned from one prepared copy per file. */
export function useFreshServer(): void {
  beforeAll(async () => {
    const template = await createDatabase()
    snapshot = await template.dumpDataDir('none')
    await template.close()
  })
  beforeEach(async () => { server = await createDatabase(undefined, snapshot) })
  afterEach(() => server.close())
}
export const person = (n: number) => ({ sub: newId(), phone: `25577700000${n}` })
export const count = async (table: string, where = 'true') => Number((await server.query<{ n: number }>(`select count(*) n from ${table} where ${where}`)).rows[0]!.n)
export const live = async (batchId: string) => liveBirds(await db.bird_movements.where('batch_id').equals(batchId).toArray())
export const on = async <T>(device: KukuDb, run: () => Promise<T>) => { useDatabase(device); return run() }

/** An owner with a synced farm, and the same account on a second phone. */
export async function twoPhones() {
  const owner = person(1)
  const remote = pgRemote(server, owner)
  const a = newDevice()
  const farm = await farmWithBirds(owner.sub)
  await syncOnce(remote)
  const b = newDevice()
  await syncOnce(remote)
  return { owner, remote, a, b, ...farm }
}

