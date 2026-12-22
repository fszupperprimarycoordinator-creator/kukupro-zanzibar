/** Business dates are plain YYYY-MM-DD strings in the farm's timezone. */
export const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam'

export function dateInZone(instant: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(instant)
}
export function today(timeZone: string = DEFAULT_TIMEZONE): string {
  return dateInZone(new Date(), timeZone)
}
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}
export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`
}
export function formatDate(date: string | null | undefined, lang: 'en' | 'sw' = 'en'): string {
  if (!date) return '-'
  return new Intl.DateTimeFormat(lang === 'sw' ? 'sw-TZ' : 'en-GB', {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(`${date}T00:00:00Z`))
}
