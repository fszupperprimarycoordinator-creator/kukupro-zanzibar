/**
 * Reads a short spoken or typed sentence about one flock's day and SUGGESTS
 * figures for the daily log. It works on the phone, saves nothing, and leaves
 * out whatever it is not sure about: a missing figure is typed by hand, a
 * wrong one might be saved.
 */
export type SpokenLang = 'sw' | 'en'
export interface Heard {
  deaths?: number; culls?: number
  feed?: { qty: number; unit: 'kg' | 'pack' }
  eggs?: { total?: number; cracked?: number; dirty?: number; rejected?: number; trays?: number }
  /** What was said with a number but not used, as it was said. */
  unused: string[]
  /** "not", "no", "or": the meaning may be turned around, so nothing is suggested. */
  unclear: boolean
  otherDay: boolean
  water: boolean
}
export const TRAY = 30

const set = (words: string) => new Set(words.split(' '))
const UNITS: Record<string, number> = { moja: 1, mmoja: 1, wili: 2, mbili: 2, tatu: 3, nne: 4, tano: 5, sita: 6, saba: 7, nane: 8, tisa: 9 }
const SW_TENS: Record<string, number> = { kumi: 10, ishirini: 20, thelathini: 30, arobaini: 40, arubaini: 40, hamsini: 50, sitini: 60, sabini: 70, themanini: 80, tisini: 90 }
const EN_SMALL: Record<string, number> = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((w, i) => [w, i]))
const EN_TENS: Record<string, number> = Object.fromEntries('twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((w, i) => [w, (i + 2) * 10]))

const WORDS = {
  sw: {
    bird: set('kuku vifaranga kifaranga majogoo jogoo mitetea tetea'), egg: set('mayai yai'), tray: set('trei tray treya'), pack: set('mifuko mfuko magunia gunia viroba kiroba'), kg: set('kilo kg kilogramu'),
    deathNoun: set('vifo kifo'), died: set('amekufa wamekufa alikufa walikufa aliyekufa waliokufa amefariki wamefariki waliofariki vimekufa vilivyokufa'), culled: set('ameondolewa wameondolewa aliyeondolewa walioondolewa nimewaondoa tumewaondoa'),
    cracked: set('limepasuka yamepasuka yaliyopasuka limevunjika yamevunjika yaliyovunjika'), dirty: set('chafu machafu'), rejected: set('yamekataliwa yaliyokataliwa mabovu bovu yaliyooza yameoza'), feed: set('chakula pumba'),
    not: set('hakuna si sio siyo hapana hawajafa hawakufa hajafa hakufa bila au ama hayajapasuka'), other: set('nimeuza tumeuza yameuzwa wameuzwa mauzo nimenunua tumenunua kununua manunuzi tumepokea nimepokea imebaki imebakia yamebaki zimebaki wamebaki iliyobaki iliyobakia limebaki kilichobaki'), days: set('jana juzi kesho'), water: set('maji'), skip: set('ni wa ya za la cha leo wangu wetu jumla'),
  },
  en: {
    bird: set('bird birds chicken chickens hen hens chick chicks broiler broilers layer layers cock cocks'), egg: set('egg eggs'), tray: set('tray trays'), pack: set('bag bags sack sacks'), kg: set('kg kilo kilos kilogram kilograms'),
    deathNoun: set('death deaths'), died: set('died dead'), culled: set('culled culls cull'),
    cracked: set('cracked broken'), dirty: set('dirty'), rejected: set('rejected bad rotten'), feed: set('feed mash'),
    not: set('no not none never without or didnt dont'), other: set('sold bought buy received left remaining remain'), days: set('yesterday tomorrow'), water: set('water'), skip: set('of the my our'),
  },
} as const
type Vocab = Record<keyof (typeof WORDS)['sw'], ReadonlySet<string>>

interface Num { value: number; from: number; to: number; living: boolean }
const DIGITS = /^\d+(\.\d+)?$/

/** Counting words change with what is counted: watatu, matatu, mitatu, vitatu. */
function swUnit(w: string): number | null {
  if (w in UNITS && w !== 'wili') return UNITS[w]!
  const m = /^(m|wa|mi|ma|vi|ki|ji|li)(moja|wili|tatu|nne|tano|nane)$/.exec(w)
  return m ? UNITS[m[2]!]! : null
}
function swNumber(w: string[], at: number): Num | null {
  let i = at, sum = 0, living = false, found = false
  const joined = (k: number) => (w[k] === 'na' ? k + 1 : k)
  const unit = (k: number) => { const n = w[k] === undefined ? null : swUnit(w[k]!); if (n !== null) living ||= /^(m|wa)(moja|wili|tatu|nne|tano|nane)$/.test(w[k]!) && w[k] !== 'moja'; return n }
  if (w[i] === 'sifuri') return { value: 0, from: at, to: at + 1, living }
  for (const [word, size] of [['elfu', 1000], ['mia', 100]] as const) {
    const k = found ? joined(i) : i
    if (w[k] !== word) continue
    const ten = size === 1000 ? SW_TENS[w[k + 1]!] : undefined
    // "elfu kumi na mbili" can be 12,000 or 10,002.
    if (ten && w[k + 2] === 'na' && unit(k + 3) !== null) return { value: NaN, from: at, to: k + 4, living }
    const n = ten ?? unit(k + 1)
    sum += (n ?? 1) * size; i = k + (n === null ? 1 : 2); found = true
  }
  const k = found ? joined(i) : i
  if (w[k]! in SW_TENS) { sum += SW_TENS[w[k]!]!; i = k + 1; found = true }
  // After a larger number a single one needs "na", or it is the next number.
  if (!found || w[i] === 'na') { const j = found ? i + 1 : i, n = unit(j); if (n !== null) { sum += n; i = j + 1; found = true } }
  return found ? { value: sum, from: at, to: i, living } : null
}
function enNumber(w: string[], at: number): Num | null {
  let i = at, sum = 0, part = 0, found = false, last = 1e9
  for (;;) {
    const k = found && w[i] === 'and' && last >= 100 ? i + 1 : i, x = w[k]
    if (x === undefined) break
    if (x === 'hundred' && found && part > 0 && part < 10) { part *= 100; last = 100; i = k + 1 }
    else if (x === 'thousand' && found && part > 0) { sum += part * 1000; part = 0; last = 1000; i = k + 1 }
    else if (x === 'a' && !found && (w[k + 1] === 'hundred' || w[k + 1] === 'thousand')) { part = 1; found = true; i = k + 1 }
    else if (x in EN_TENS && last > 90) { part += EN_TENS[x]!; last = 20; found = true; i = k + 1 }
    else if (x in EN_SMALL && (last > 90 || (last === 20 && EN_SMALL[x]! > 0 && EN_SMALL[x]! < 10))) { part += EN_SMALL[x]!; last = 1; found = true; i = k + 1 }
    else break
  }
  return found ? { value: sum + part, from: at, to: i, living: false } : null
}
function numbers(w: string[], lang: SpokenLang): Num[] {
  const out: Num[] = []
  for (let i = 0; i < w.length;) {
    const n = DIGITS.test(w[i]!) ? { value: Number(w[i]), from: i, to: i + 1, living: false } : lang === 'sw' ? swNumber(w, i) : enNumber(w, i)
    if (!n) { i++; continue }
    const half = lang === 'sw' ? w[n.to] === 'na' && w[n.to + 1] === 'nusu' : w[n.to] === 'and' && w[n.to + 1] === 'a' && w[n.to + 2] === 'half'
    if (half) { n.value += 0.5; n.to += lang === 'sw' ? 2 : 3 }
    out.push(n); i = n.to
  }
  return out
}
const split = (text: string) => text.toLowerCase().normalize('NFKC').replace(/['’‘]/g, '').replace(/(\d)[,\s](?=\d{3}(?!\d))/g, '$1').replace(/(\d)(?=[a-z])/g, '$1 ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ').replace(/[^\p{L}\p{N}. ]+/gu, ' ').split(/\s+/).filter(Boolean)

type Kind = 'bird' | 'egg' | 'tray' | 'pack' | 'kg'
type Mark = 'died' | 'culled' | 'cracked' | 'dirty' | 'rejected'
const KINDS: Kind[] = ['tray', 'egg', 'pack', 'kg', 'bird'], EGG_MARKS: Mark[] = ['cracked', 'dirty', 'rejected'], BIRD_MARKS: Mark[] = ['died', 'culled']
interface Unit extends Num { kind: Kind; mark?: Mark }

export function readSentence(text: string, lang: SpokenLang): Heard {
  const w = split(text), v: Vocab = WORDS[lang], has = (words: ReadonlySet<string>) => w.some((x) => words.has(x))
  const nums = numbers(w, lang)
  const said = (n: Num) => w.slice(n.from, n.to).join(' ')
  const out: Heard = { unused: [], unclear: has(v.not), otherDay: has(v.days), water: has(v.water) }
  if (out.unclear) return { ...out, unused: nums.map(said) }
  const kindOf = (x: string | undefined) => (x === undefined ? undefined : KINDS.find((k) => v[k].has(x)))
  const markOf = (x: string | undefined) => (x === undefined ? undefined : [...BIRD_MARKS, ...EGG_MARKS].find((k) => v[k as 'died'].has(x)))

  // 1. What does each number count? Kiswahili names it before the number, English after.
  const units: Unit[] = [], unused: Num[] = [], taken = new Set<number>()
  nums.forEach((n, index) => {
    const step = lang === 'sw' ? -1 : 1, edge = lang === 'sw' ? (nums[index - 1]?.to ?? 0) - 1 : nums[index + 1]?.from ?? w.length
    let kind: Kind | undefined, mark: Mark | undefined, i = lang === 'sw' ? n.from - 1 : n.to
    const seen: number[] = []
    for (; i !== edge && !kind; i += step) {
      const x = w[i]!
      if (taken.has(i)) break
      if (v.deathNoun.has(x)) { kind = 'bird'; mark = 'died' }
      else if (markOf(x) && !mark) mark = markOf(x)
      else if (kindOf(x)) kind = kindOf(x)
      else if (!v.skip.has(x)) break
      seen.push(i)
    }
    // "deaths 3", "deaths: 3"
    if (!kind && lang === 'en' && v.deathNoun.has(w[n.from - 1] ?? '')) { kind = 'bird'; mark = 'died'; seen.splice(0) }
    // "yamepasuka matatu" and "3 cracked" after eggs; "3 died"; "watatu wamekufa" at the start or after "na".
    // "50 kg" is said both ways round.
    if (!kind && lang === 'sw' && DIGITS.test(w[n.from]!) && v.kg.has(w[n.to] ?? '') && nums[index + 1]?.from !== n.to + 1) { kind = 'kg'; seen.push(n.to) }
    const before = units.at(-1)
    if (!kind && mark && EGG_MARKS.includes(mark) && before && (before.kind === 'egg' || before.kind === 'tray')) kind = 'egg'
    if (!kind && lang === 'en' && mark && BIRD_MARKS.includes(mark)) kind = 'bird'
    if (!kind && lang === 'sw') {
      const next = markOf(w[n.to]), prev = w[n.from - 1]
      if (next && BIRD_MARKS.includes(next) && (n.living || DIGITS.test(w[n.from]!)) && (prev === undefined || prev === 'leo' || prev === 'na')) kind = 'bird'
      else if (next && EGG_MARKS.includes(next) && before?.kind === 'egg' && n.from - before.to <= 2) kind = 'egg'
    }
    if (!kind || Number.isNaN(n.value)) { unused.push(n); return }
    seen.forEach((k) => taken.add(k))
    units.push({ ...n, kind, mark, from: Math.min(n.from, ...seen), to: Math.max(n.to, ...seen.map((k) => k + 1)) })
  })

  // 2. A mark outside the unit: "kuku watatu wamekufa" or "wamekufa kuku watatu". One way for the whole sentence, or not at all.
  const all = [...units, ...unused].sort((a, b) => a.from - b.from)
  const gap = (from: number, to: number, marks: Mark[]) => { for (let i = from; i < to; i++) if (!taken.has(i)) { const m = markOf(w[i]); if (m && marks.includes(m)) return m } }
  for (const [kinds, marks] of [[['bird'], BIRD_MARKS], [['egg', 'tray'], EGG_MARKS]] as const) {
    const open = units.filter((u) => (kinds as readonly Kind[]).includes(u.kind) && !u.mark)
    const at = (u: Unit) => all.findIndex((x) => x.from === u.from)
    const after = open.map((u) => gap(u.to, all[at(u) + 1]?.from ?? w.length, marks)), ahead = open.map((u) => gap(all[at(u) - 1]?.to ?? 0, u.from, marks))
    const use = marks === EGG_MARKS || (after.every(Boolean) && !ahead[0]) ? after : ahead.every(Boolean) && !after.at(-1) ? ahead : open.length === 1 && !(after[0] && ahead[0]) ? [after[0] ?? ahead[0]] : []
    open.forEach((u, i) => { u.mark = use[i] })
  }

  // 3. Keep only what is whole, said once, and fits together.
  const reject = (...us: Unit[]) => us.forEach((u) => { if (!unused.includes(u)) unused.push(u) })
  const whole = (u: Unit) => Number.isInteger(u.value)
  const once = (us: Unit[]): number | undefined => { if (us.length === 1 && whole(us[0]!)) return us[0]!.value; reject(...us); return undefined }
  const birds = units.filter((u) => u.kind === 'bird')
  reject(...birds.filter((u) => !u.mark || !BIRD_MARKS.includes(u.mark)))
  const deaths = once(birds.filter((u) => u.mark === 'died')), culls = once(birds.filter((u) => u.mark === 'culled'))
  if (deaths !== undefined) out.deaths = deaths
  if (culls !== undefined) out.culls = culls

  // Bought, sold or left over is something else than used or collected today.
  const elsewhere = has(v.other), eggUnits = units.filter((u) => u.kind === 'egg' || u.kind === 'tray')
  if (elsewhere) reject(...eggUnits)
  else if (eggUnits.length) {
    const eggs: NonNullable<Heard['eggs']> = {}
    for (const m of EGG_MARKS) { const n = once(eggUnits.filter((u) => u.kind === 'egg' && u.mark === m)); if (n !== undefined) eggs[m as 'dirty'] = n }
    reject(...eggUnits.filter((u) => u.mark && (u.kind === 'tray' || !EGG_MARKS.includes(u.mark))))
    const loose = eggUnits.filter((u) => u.kind === 'egg' && !u.mark), trays = eggUnits.filter((u) => u.kind === 'tray' && !u.mark)
    const added = trays.length === 1 && loose.length === 1 && loose[0]!.from === trays[0]!.to + 1 && ['na', 'and'].includes(w[trays[0]!.to]!)
    if (trays.length && loose.length && !added) reject(...trays, ...loose)
    else {
      const n = once(loose), k = once(trays)
      if (k !== undefined) { eggs.trays = k; eggs.total = k * TRAY + (n ?? 0) } else if (n !== undefined) eggs.total = n
    }
    const flawed = (eggs.cracked ?? 0) + (eggs.dirty ?? 0) + (eggs.rejected ?? 0)
    if (eggs.total !== undefined && flawed > eggs.total) reject(...eggUnits)
    else if (Object.keys(eggs).length) out.eggs = eggs
  }

  const feeds = units.filter((u) => u.kind === 'pack' || u.kind === 'kg')
  if (feeds.length === 1 && has(v.feed) && !elsewhere) out.feed = { qty: feeds[0]!.value, unit: feeds[0]!.kind as 'kg' | 'pack' }
  else reject(...feeds)
  out.unused = [...new Set(unused)].sort((a, b) => a.from - b.from).map(said)
  return out
}
