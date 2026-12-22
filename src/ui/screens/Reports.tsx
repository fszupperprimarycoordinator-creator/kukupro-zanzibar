import { useMemo, useState } from 'react'
import { useAction, useApp, useCan } from '../app-context'
import { Button, Card, DataTable, ErrorLine, Note, Page, Select, TextField } from '../kit'
import { buildReport, REPORTS, type ReportId } from '../../reports/build'
import { download, fileName, reportPdf, reportXlsx, show } from '../../reports/export'
import { addDays, monthStart } from '../../domain/dates'

const NEEDS = { stock: 'stock.read', purchases: 'stock.manage', sales: 'sales', market: 'sales', pnl: 'finance', batch_pnl: 'finance', budget: 'finance', forecast: 'finance' } as const
export function Reports({ id: raw, batchId }: { id?: string; batchId?: string }) {
  const { t, lang, data, today } = useApp()
  const can = useCan()
  const { busy, error, run } = useAction(t)
  const allowed = REPORTS.filter((r) => !(r in NEEDS) || can(NEEDS[r as keyof typeof NEEDS]))
  const batches = data.batches.filter((b) => b.status !== 'planned')
  const [id, setId] = useState<ReportId>(allowed.includes(raw as ReportId) ? (raw as ReportId) : 'operations')
  const [batch, setBatch] = useState(batchId ?? batches[0]?.id ?? '')
  const [from, setFrom] = useState(batches.find((b) => b.id === batchId)?.arrival_date ?? monthStart(addDays(today, -20)))
  const [to, setTo] = useState(today)
  const report = useMemo(() => buildReport(data, { id, from, to, batchId: batch }, t), [data, id, from, to, batch, t])
  return <Page title={t('nav.reports')} actions={<><Button kind="primary" disabled={busy} onClick={() => void run(async () => download(await reportPdf(report, t, lang), fileName(report, 'pdf')))}>{t('act.pdf')}</Button><Button disabled={busy} onClick={() => void run(async () => download(await reportXlsx(report, t), fileName(report, 'xlsx')))}>{t('act.xlsx')}</Button></>}>
    <ErrorLine text={error} />
    <Card><Select label={t('rep.choose')} value={id} onChange={setId} options={allowed.map((r) => [r, t(`rep.${r}`)] as const)} />
      {id === 'batch_pnl' && <Select label={t('f.batch')} value={batch} onChange={setBatch} options={batches.length ? batches.map((b) => [b.id, b.code] as const) : [['', t('f.none')]]} />}
      {id !== 'budget' && <div className="two">{id !== 'forecast' && <TextField type="date" max={to} label={t('f.from')} value={from} onChange={(v) => v && setFrom(v)} />}<TextField type="date" max={today} label={t('f.to')} value={to} onChange={(v) => v && setTo(v)} /></div>}</Card>
    {report.notes.map((n) => <Note key={n}>{n}</Note>)}
    {report.sections.map((s) => {
      // Record IDs are for tracing in the exports; on screen they only add noise.
      const cols = s.columns.map((c, i) => ({ c, i })).filter((x) => x.c.title !== t('rc.id'))
      return <Card key={s.title} title={s.title}>{s.rows.length === 0 ? <p className="hint">{t('rep.empty')}</p> : <DataTable label={s.title} head={cols.map(({ c }) => ({ title: c.title, num: c.type !== 'text' && c.type !== 'date' }))} rows={s.rows.slice(0, 200).map((r) => cols.map(({ c, i }) => show(r[i]!, c.type, lang)))} foot={s.total && cols.map(({ c, i }) => show(s.total![i]!, c.type, lang))} />}{s.notes?.map((n) => <p key={n} className="hint">{n}</p>)}</Card>
    })}
  </Page>
}
