import { dictionary, type Key } from './dictionary'
export type Lang = 'en' | 'sw'
export type { Key }
export type Translate = (key: Key, values?: Record<string, string | number>) => string

export function translator(lang: Lang): Translate {
  const index = lang === 'en' ? 0 : 1
  return (key, values) => {
    const text: string = dictionary[key][index]
    return values ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole)) : text
  }
}
export const isKey = (key: string): key is Key => key in dictionary
