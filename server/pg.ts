import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite, type Transaction } from '@electric-sql/pglite'

const root = join(import.meta.dirname, '..', 'supabase')

/** An embedded Postgres with the real migrations applied. Development and tests only. */
export async function createDatabase(dataDir?: string, snapshot?: Blob): Promise<PGlite> {
  const db = new PGlite({ dataDir, loadDataDir: snapshot })
  const { rows } = await db.query<{ ready: boolean }>(`select to_regclass('public.farms') is not null as ready`)
  if (!rows[0]!.ready) {
    await db.exec(readFileSync(join(root, 'dev', 'bootstrap.sql'), 'utf8'))
    for (const file of readdirSync(join(root, 'migrations')).sort()) {
      await db.exec(readFileSync(join(root, 'migrations', file), 'utf8'))
    }
  }
  return db
}

export interface Claims { sub: string; phone?: string }
/** Runs as Supabase would run an API request: the `authenticated` role plus the caller's token claims. */
export function asUser<T>(db: PGlite, claims: Claims | null, run: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims ? JSON.stringify(claims) : ''])
    await tx.exec(`set local role ${claims ? 'authenticated' : 'anon'}`)
    return run(tx)
  }) as Promise<T>
}
export async function callRpc(db: PGlite, claims: Claims | null, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (!['push_ops', 'pull_changes', 'my_farms', 'claim_memberships'].includes(name)) throw new Error('unknown function')
  const keys = Object.keys(args)
  if (keys.some((k) => !/^p_[a-z_]+$/.test(k))) throw new Error('bad argument')
  return asUser(db, claims, async (tx) => {
    const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ')
    const values = keys.map((k) => (typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]))
    const { rows } = await tx.query<{ r: unknown }>(`select public.${name}(${list}) as r`, values)
    return rows[0]!.r
  })
}
