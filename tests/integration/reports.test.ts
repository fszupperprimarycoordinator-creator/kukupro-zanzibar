import { beforeEach, describe, expect, it } from 'vitest'
import { newDevice, TODAY } from '../helpers'
import { loadFarm } from '../farm-data'
import { translator } from '../../src/i18n'
import { dictionary } from '../../src/i18n/dictionary'
import { createDemoFarm } from '../../src/data/demo'
import { db, newId } from '../../src/data/db'
import { buildReport, REPORTS, receiptText, type FarmData } from '../../src/reports/build'
import { reportPdf, workbookSheets } from '../../src/reports/export'
import { addDays } from '../../src/domain/dates'
import { liveBirds } from '../../src/domain/flock'

const t = translator('en')
const from = addDays(TODAY, -200)
let farm: FarmData
beforeEach(async () => { newDevice(); farm = await loadFarm(await createDemoFarm(newId(), t)) })

describe('reports (acceptance test 20)', () => {
  it('every report exports with period, currency, demo label and notes', async () => {
    const batchId = farm.batches.find((b) => b.production_group === 'layers')!.id
    for (const id of REPORTS) for (const lang of ['en', 'sw'] as const) {
      const tr = translator(lang)
      const r = buildReport(farm, { id, from, to: TODAY, batchId }, tr)
      expect(r.sections.length, id).toBeGreaterThan(0)
      expect(r.notes).toContain(tr('demo.banner'))
      for (const s of r.sections) for (const row of [...s.rows, ...(s.total ? [s.total] : [])]) expect(row, `${id} ${s.title}`).toHaveLength(s.columns.length)
      expect(new TextDecoder().decode(await (await reportPdf(r, tr, lang)).slice(0, 4).arrayBuffer())).toBe('%PDF')
      const cells = JSON.stringify(workbookSheets(r, tr))
      expect(cells).toContain('TZS')
      expect(cells).toContain(tr('demo.banner'))
      expect(cells).not.toMatch(/NaN|undefined|Infinity/)
    }
  })
  it('totals equal the ledgers, and money is numeric in the spreadsheet', () => {
    const sales = buildReport(farm, { id: 'sales', from, to: TODAY }, t)
    const expected = farm.sales.reduce((a, s) => a + s.total_tzs, 0)
    expect(sales.sections.flatMap((s) => s.total ?? [])).toContain(expected)
    expect(JSON.stringify(workbookSheets(sales, t))).toContain(`"value":${expected}`)
    const ops = buildReport(farm, { id: 'operations', from, to: TODAY }, t)
    expect(ops.sections[0]!.total).toContain(liveBirds(farm.birds))
  })
  it('a period with no records gives empty tables, not errors', () => {
    for (const id of REPORTS) expect(() => buildReport(farm, { id, from: '2001-01-01', to: '2001-01-31', batchId: farm.batches[0]!.id }, t)).not.toThrow()
  })
  it('a customer receipt shows no batch code or cost', () => {
    const sale = farm.sales[0]!
    const text = receiptText({ farm: farm.farm, sale, lines: farm.saleItems.filter((l) => l.sale_id === sale.id), buyer: null, payments: [] }, t, 'en')
    for (const b of farm.batches) expect(text).not.toContain(b.code)
    expect(text).toContain('TZS')
  })
})

describe('demo farm', () => {
  it('is flagged, and never queued for upload', async () => {
    expect(farm.farm.is_demo).toBe(true)
    expect(await db.ops.count()).toBe(0)
  })
})

it('both languages have every string, with the same placeholders', () => {
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
  for (const [key, [en, sw]] of Object.entries(dictionary)) {
    expect(en && sw, key).toBeTruthy()
    expect(slots(sw), key).toEqual(slots(en))
  }
})
