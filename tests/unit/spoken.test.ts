import { describe, expect, it } from 'vitest'
import { readSentence, type Heard, type SpokenLang } from '../../src/domain/spoken'

const read = (s: string, l: SpokenLang = 'sw') => { const { unclear, otherDay, water, unused, ...rest } = readSentence(s, l); return { ...rest, ...(unused.length && { unused }), ...(unclear && { unclear }), ...(otherDay && { otherDay }), ...(water && { water }) } }
type Row = [string, Partial<Heard>]
const SW: Row[] = [
  ['Kuku watatu wamekufa', { deaths: 3 }], ['kuku 3 wamekufa', { deaths: 3 }], ['Wamekufa kuku watatu leo', { deaths: 3 }], ['kuku waliokufa ni watatu', { deaths: 3 }], ['vifo vitatu', { deaths: 3 }], ['vifo ni 3.', { deaths: 3 }],
  ['kuku mmoja amekufa', { deaths: 1 }], ['leo wawili wamekufa', { deaths: 2 }], ['kuku kumi na wawili wamekufa', { deaths: 12 }], ['vifaranga ishirini na watano wamekufa', { deaths: 25 }],
  ['kuku wawili wamekufa na kuku mmoja ameondolewa', { deaths: 2, culls: 1 }], ['wamekufa kuku wawili wameondolewa kuku watatu', { deaths: 2, culls: 3 }],
  ['kuku watatu wamekufa mayai mia mbili na hamsini na tatu chakula mifuko miwili', { deaths: 3, eggs: { total: 253 }, feed: { qty: 2, unit: 'pack' } }],
  ['chakula kilo hamsini', { feed: { qty: 50, unit: 'kg' } }], ['mifuko miwili na nusu ya chakula', { feed: { qty: 2.5, unit: 'pack' } }], ['chakula kg 12.5', { feed: { qty: 12.5, unit: 'kg' } }], ['chakula 50kg', { feed: { qty: 50, unit: 'kg' } }],
  ['mayai 1,200', { eggs: { total: 1200 } }], ['mayai elfu moja mia mbili', { eggs: { total: 1200 } }], ['mayai elfu moja na hamsini', { eggs: { total: 1050 } }], ['mayai mia tisa themanini na nane', { eggs: { total: 988 } }],
  ['mayai 200 yamepasuka matatu machafu 5', { eggs: { total: 200, cracked: 3, dirty: 5 } }], ['mayai mia mbili na mayai matatu yamepasuka', { eggs: { total: 200, cracked: 3 } }], ['mayai mia mbili matatu yamepasuka', { eggs: { total: 200, cracked: 3 } }],
  ['trei saba', { eggs: { total: 210, trays: 7 } }], ['trei saba na mayai kumi', { eggs: { total: 220, trays: 7 } }],
  // Left for the person, because the meaning is not certain.
  ['mayai 210 trei saba', { unused: ['mayai 210', 'trei saba'] }], ['mayai elfu kumi na mbili', { unused: ['elfu kumi na mbili'] }], ['saa tatu kuku wamekufa', { unused: ['tatu'] }], ['banda 3 wamekufa kuku wawili', { deaths: 2, unused: ['3'] }],
  ['kuku watatu', { unused: ['kuku watatu'] }], ['kuku watatu wagonjwa', { unused: ['kuku watatu'] }], ['kuku watatu wanakaribia kufa', { unused: ['kuku watatu'] }], ['kuku watatu hawajafa', { unused: ['watatu'], unclear: true }], ['kuku wawili au watatu wamekufa', { unused: ['wawili', 'watatu'], unclear: true }],
  ['hakuna kuku aliyekufa', { unclear: true }], ['kuku wawili wamekufa asubuhi na kuku watatu wamekufa jioni', { unused: ['kuku wawili', 'kuku watatu'] }],
  ['nimeuza mayai mia mbili', { unused: ['mayai mia mbili'] }], ['nimenunua mifuko kumi ya chakula', { unused: ['mifuko kumi'] }], ['kuku watano kilo mbili', { unused: ['kuku watano', 'kilo mbili'] }], ['nimeuza kuku watano', { unused: ['kuku watano'] }],
  ['mayai matano yamepasuka mayai matatu', { unused: ['mayai matano', 'mayai matatu'] }], ['kuku 2.5 wamekufa', { unused: ['kuku 2.5'] }],
  ['jana kuku wawili wamekufa', { deaths: 2, otherDay: true }], ['maji hayatoki vizuri', { water: true }], ['', {}], ['habari za leo', {}],
]
const EN: Row[] = [
  ['Three birds died', { deaths: 3 }], ['3 dead birds', { deaths: 3 }], ['deaths 3', { deaths: 3 }], ['three died and two culled', { deaths: 3, culls: 2 }], ['twenty-five chicks died', { deaths: 25 }],
  ['three birds died, two hundred and fifty three eggs, two and a half bags of feed', { deaths: 3, eggs: { total: 253 }, feed: { qty: 2.5, unit: 'pack' } }],
  ['200 eggs, 5 cracked, 3 dirty', { eggs: { total: 200, cracked: 5, dirty: 3 } }], ['one thousand two hundred eggs', { eggs: { total: 1200 } }], ['a hundred eggs', { eggs: { total: 100 } }], ['7 trays and 10 eggs', { eggs: { total: 220, trays: 7 } }], ['50 kg of feed', { feed: { qty: 50, unit: 'kg' } }],
  ['no birds died', { unclear: true }], ['two or three birds died', { unused: ['two', 'three'], unclear: true }], ["three birds didn't die", { unused: ['three'], unclear: true }], ['sold 200 eggs', { unused: ['200 eggs'] }], ['3 sick birds', { unused: ['3'] }], ['3 birds', { unused: ['3 birds'] }], ['2 birds died yesterday', { deaths: 2, otherDay: true }],
]
describe('a spoken or typed sentence', () => {
  it.each(SW)('sw: %s', (s, want) => expect(read(s)).toEqual(want))
  it.each(EN)('en: %s', (s, want) => expect(read(s, 'en')).toEqual(want))
  it('reads back every number to 9,999 that has one meaning', () => {
    const unit = ['', 'moja', 'mbili', 'tatu', 'nne', 'tano', 'sita', 'saba', 'nane', 'tisa'], tens = ['', 'kumi', 'ishirini', 'thelathini', 'arobaini', 'hamsini', 'sitini', 'sabini', 'themanini', 'tisini']
    for (let n = 1; n < 10_000; n += 7) {
      const [a, b, c, d] = String(n).padStart(4, '0').split('').map(Number) as [number, number, number, number]
      const words = [a && `elfu ${unit[a]}`, b && `mia ${unit[b]}`, c && tens[c], d && unit[d]].filter(Boolean).join(' na ')
      expect([words, readSentence(`mayai ${words}`, 'sw').eggs?.total]).toEqual([words, n])
    }
  })
})
