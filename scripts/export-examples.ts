// Writes sample exports of the FICTIONAL demo farm to examples/. Run: npm run examples
import 'fake-indexeddb/auto'
import { mkdir, writeFile } from 'node:fs/promises'
import writeExcelFile from 'write-excel-file/node'
import { newId, openDb, useDatabase } from '../src/data/db'
import { createDemoFarm } from '../src/data/demo'
import { addDays, today } from '../src/domain/dates'
import { translator } from '../src/i18n'
import { buildReport, type ReportId } from '../src/reports/build'
import { receiptPdf, reportPdf, workbookSheets } from '../src/reports/export'
import { loadFarm } from '../tests/farm-data'

useDatabase(openDb('examples'))
await mkdir('examples', { recursive: true })
const save = async (name: string, blob: Blob) => writeFile(`examples/${name}`, Buffer.from(await blob.arrayBuffer()))
const wanted: [ReportId, 'en' | 'sw'][] = [['operations', 'en'], ['operations', 'sw'], ['pnl', 'en'], ['budget', 'en'], ['health', 'en'], ['growth', 'en'], ['feed', 'en'], ['purchases', 'en'], ['tasks', 'en'], ['documents', 'en'], ['forecast', 'en']]
const farm = await loadFarm(await createDemoFarm(newId(), translator('en')))
for (const [id, lang] of wanted) {
  const t = translator(lang)
  const r = buildReport(farm, { id, from: addDays(today(), -30), to: today() }, t)
  await save(`demo-${id}-${lang}.pdf`, await reportPdf(r, t, lang))
  await writeExcelFile(workbookSheets(r, t) as never).toFile(`examples/demo-${id}-${lang}.xlsx`)
}
const sale = farm.sales.find((s) => s.buyer_id)!
await save('demo-receipt-en.pdf', await receiptPdf({ farm: farm.farm, sale, lines: farm.saleItems.filter((l) => l.sale_id === sale.id), buyer: farm.buyers.find((b) => b.id === sale.buyer_id) ?? null, payments: farm.payments.filter((p) => p.sale_id === sale.id) }, translator('en'), 'en'))
console.log('Wrote examples/')
