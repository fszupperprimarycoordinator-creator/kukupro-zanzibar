import 'fake-indexeddb/auto'
import type { PGlite } from '@electric-sql/pglite'
import { callRpc, fileRequest, type Claims } from '../server/pg'
import { db, newId, openDb, useDatabase, type KukuDb } from '../src/data/db'
import { createFarm, recordArrival, type DailyLogInput, type FarmDraft } from '../src/data/commands'
import { RemoteError, type Remote } from '../src/data/remote'
import { today } from '../src/domain/dates'
import type { Batch, BirdMovement, Group } from '../src/domain/schemas'

export const TODAY = today()
export function newDevice(): KukuDb {
  const device = openDb(`test-${newId()}`)
  useDatabase(device)
  return device
}
export const draft = (birds: Partial<Record<Group, number>> = {}): FarmDraft => ({
  name: 'Test farm', island: 'unguja', district: 'Kati', tenure: 'owned', area_m2: null, construction_standard: 'standard', production_system: 'intensive',
  water_available: true, electricity_available: true, planned_start: TODAY,
  birds: { chotara: 1000, kienyeji: 1000, broiler: 1000, layers: 1000, ...birds },
  houseNames: { chotara: 'H1', kienyeji: 'H2', broiler: 'H3', layers: 'H4' },
  labels: { eggs: 'Eggs', feeds: ['Starter', 'Layer mash'], budget: 'Budget', bag: 'bag', tray: 'tray' },
})
export const batchOf = async (farmId: string, g: Group): Promise<Batch> =>
  (await db.flock_batches.where('farm_id').equals(farmId).toArray()).find((b) => b.production_group === g)!
export async function farmWithBirds(userId: string, received = 1000, date = TODAY) {
  const farmId = await createFarm(userId, draft())
  const actor = { userId, farmId }
  const layers = await batchOf(farmId, 'layers')
  await recordArrival(actor, { batchId: layers.id, date, received, hatchDate: null, chickCost: 0, transportCost: 0, paid: true, method: 'cash' })
  return { actor, farmId, batchId: layers.id }
}
export const log = (batchId: string, over: Partial<DailyLogInput> = {}): DailyLogInput => ({
  id: newId(), batchId, date: TODAY, deaths: 0, suspectedCause: '', culls: 0, feeds: [], water: 'ok', waterLitres: null, eggs: null, observations: '', healthNote: '', ...over,
})
export function pgRemote(server: PGlite, claims: Claims): Remote {
  const file = async (method: 'POST' | 'GET' | 'DELETE', path: string, data?: ArrayBuffer, mime?: string) => {
    const r = await fileRequest(server, claims, method, 'farm-files', path, data && new Uint8Array(data), mime)
    if (r.status !== 200) throw new RemoteError(r.status, r.message ?? '')
    return r
  }
  return {
    upload: async (path, data, mime) => void (await file('POST', path, data, mime)),
    download: async (path) => new Uint8Array((await file('GET', path)).bytes!).buffer,
    remove: async (path) => void (await file('DELETE', path)),
    requestCode: async () => {}, verifyCode: async () => { throw new Error('unused') },
    // Through JSON, as over HTTP.
    rpc: async (name, args) => JSON.parse(JSON.stringify(await callRpc(server, claims, name, args))),
  }
}
export const bird = (kind: BirdMovement['kind'], quantity: number, event_date = '2026-01-01', extra: Partial<BirdMovement> = {}): BirdMovement => ({
  id: newId(), farm_id: 'f', created_at: '', updated_at: '', created_by: 'u', updated_by: 'u', version: 0, batch_id: 'b', kind, quantity, event_date,
  log_id: null, sale_id: null, related_batch_id: null, suspected_cause: '', notes: '', reverses_id: null, ...extra,
})
