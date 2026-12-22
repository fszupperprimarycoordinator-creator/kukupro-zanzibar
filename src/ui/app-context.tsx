import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Actor } from '../data/db'
import type { FarmData } from '../reports/build'
import type { Lang, Translate, Key } from '../i18n'
import { isKey } from '../i18n'
import { AppError } from '../domain/errors'
import { can, type Permission } from '../domain/permissions'
import { parseNumber, toMilli } from '../domain/units'
import { formatDate, isIsoDate } from '../domain/dates'
import type { Role } from '../domain/schemas'

export interface AppState { t: Translate; lang: Lang; setLang: (l: Lang) => void; data: FarmData; actor: Actor; role: Role | null; today: string; notify: (text: string) => void }
export const AppContext = createContext<AppState | null>(null)
export function useApp(): AppState {
  const c = useContext(AppContext)
  if (!c) throw new Error('outside farm')
  return c
}
export const useCan = () => { const { role } = useApp(); return (p: Permission) => can(role, p) }
export const LangContext = createContext<{ t: Translate; lang: Lang; setLang: (l: Lang) => void } | null>(null)
export const useLang = () => useContext(LangContext)!

export function useFarmData(farmId: string | null): FarmData | null | undefined {
  return useLiveQuery(async () => {
    if (!farmId) return null
    const of = <T,>(table: { where(k: string): { equals(v: string): { toArray(): PromiseLike<T[]> } } }) => table.where('farm_id').equals(farmId).toArray()
    const [farm, houses, batches, logs, birds, eggs, items, stock, buyers, sales, saleItems, expenses, payments, budgets, budgetLines, treatments, healthEvents, plans, weights, profiles, suppliers, orders, members, tasks, taskEvents, documents, eggWeights, layouts, prices, weather, pendingChanges] = await Promise.all([
      db.farms.get(farmId), of(db.houses), of(db.flock_batches), of(db.daily_flock_logs), of(db.bird_movements), of(db.egg_production_logs), of(db.inventory_items), of(db.inventory_movements),
      of(db.buyers), of(db.sales), of(db.sale_items), of(db.expenses), of(db.payments), of(db.budget_versions), of(db.budget_line_items), of(db.treatment_records), of(db.health_events), of(db.vaccination_events), of(db.weight_samples), of(db.breed_profiles), of(db.suppliers), of(db.purchase_orders), of(db.farm_memberships), of(db.tasks), of(db.task_events), of(db.documents), of(db.egg_weight_samples), of(db.site_layouts), of(db.price_observations), of(db.weather_observations), db.ops.where('farm_id').equals(farmId).count()])
    return farm ? { farm, houses, batches, logs, birds, eggs, items, stock, buyers, sales, saleItems, expenses, payments, budgets, budgetLines, treatments, healthEvents, plans, weights, profiles, suppliers, orders, members, tasks, taskEvents, documents, eggWeights, layouts, prices, weather, pendingChanges } as FarmData : null
  }, [farmId])
}

// ---------------------------------------------------------------- routing: works on any static host and offline

const onHash = (l: () => void) => { window.addEventListener('hashchange', l); return () => window.removeEventListener('hashchange', l) }
export const useRoute = () => useSyncExternalStore(onHash, () => window.location.hash.slice(1) || '/')
export const go = (path: string) => { window.location.hash = path }

// ---------------------------------------------------------------- forms

export function errorText(e: unknown, t: Translate, lang?: Lang): string {
  if (e instanceof AppError) {
    // A rule that spans several fields names its own message.
    const rule = `err.${e.values.detail}`
    if (e.code === 'invalid_field' && isKey(rule)) return t(rule)
    const key = `err.${e.code}`
    if (isKey(key)) return t(key, typeof e.values.until === 'string' ? { ...e.values, until: formatDate(e.values.until, lang ?? (document.documentElement.lang === 'sw' ? 'sw' : 'en')) } : e.values)
  }
  console.error(e)
  return t('err.unknown')
}
/** Runs a save: blocks double taps, shows a clear message on failure, and never hides one. */
export function useAction(t: Translate) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try { await work(); return true } catch (e) { setError(errorText(e, t)); return false } finally { setBusy(false) }
  }, [t])
  return { busy, error, run, setError }
}
/** True once `active` has lasted long enough that the person should be told. */
export function useSlow(active: boolean): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!active) return
    const id = setTimeout(() => setSlow(true), 8_000)
    return () => { clearTimeout(id); setSlow(false) }
  }, [active])
  return slow
}
export function useForm<T extends object>(initial: T | (() => T)) {
  const [f, setAll] = useState<T>(initial)
  const set = useCallback(<K extends keyof T>(key: K) => (value: T[K]) => setAll((old) => ({ ...old, [key]: value })), [])
  return { f, set, setAll }
}
export const read = {
  number(text: string, label: string, blank: number | null = null): number {
    if (!text.trim() && blank !== null) return blank
    const n = parseNumber(text)
    if (n === null) throw new AppError('number', { field: label })
    return n
  },
  int(text: string, label: string, blank: number | null = null): number {
    const n = read.number(text, label, blank)
    if (!Number.isInteger(n)) throw new AppError('whole', { field: label })
    return n
  },
  optionalInt: (text: string, label: string): number | null => (text.trim() ? read.int(text, label) : null),
  milli: (text: string, label: string, blank: number | null = null): number => toMilli(read.number(text, label, blank)),
  text(text: string, label: string): string {
    if (!text.trim()) throw new AppError('required', { field: label })
    return text.trim()
  },
  date(text: string, label: string): string {
    if (!isIsoDate(text)) throw new AppError('required', { field: label })
    return text
  },
}
export type { Key, ReactNode }
