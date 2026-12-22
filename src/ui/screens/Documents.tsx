import { useEffect, useId, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { go, read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, CorrectSheet, Empty, FormFoot, Note, opt, Page, Select, Sheet, TextField, useDate } from '../kit'
import { prepareFile, type PreparedFile } from '../image'
import * as c from '../../data/commands'
import { db, newId } from '../../data/db'
import { fetchFile, retryFile } from '../../data/sync'
import { AppError } from '../../domain/errors'
import { addDays } from '../../domain/dates'
import { EXPIRY_WARNING_DAYS } from '../../domain/attention'
import { download } from '../../reports/export'
import { DOCUMENT_KINDS, type FarmDocument, type LinkTable } from '../../domain/schemas'

const useFile = (id: string) => useLiveQuery(() => db.files.get(id).then((f) => f ?? null), [id])
function useUrl(data: ArrayBuffer | null | undefined, mime: string): string | null {
  const url = useMemo(() => (data ? URL.createObjectURL(new Blob([data], { type: mime })) : null), [data, mime])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  return url
}
function Thumb({ doc }: { doc: FarmDocument }) {
  const file = useFile(doc.id)
  const url = useUrl(doc.mime === 'image/jpeg' ? file?.data : null, doc.mime)
  return url ? <img className="thumb" src={url} alt="" /> : <span className="thumb" aria-hidden="true">{doc.mime === 'application/pdf' ? 'PDF' : '…'}</span>
}
function Expiry({ doc }: { doc: FarmDocument }) {
  const { t, today } = useApp()
  const date = useDate()
  if (!doc.expiry_date) return null
  return <Badge tone={doc.expiry_date < today ? 'bad' : doc.expiry_date <= addDays(today, EXPIRY_WARNING_DAYS) ? 'warn' : 'plain'}>{t(doc.expiry_date < today ? 'doc.expired_on' : 'doc.valid_to', { date: date(doc.expiry_date) })}</Badge>
}
function DocumentList({ docs }: { docs: FarmDocument[] }) {
  const { t } = useApp()
  const date = useDate()
  return <ul className="list">{docs.map((d) => <li key={d.id}><a className="item" href={`#/document/${d.id}`}><Thumb doc={d} /><span className="grow"><strong>{d.title}</strong><br /><span className="hint">{t(`doc.kind.${d.kind}`)} · {date(d.doc_date)}</span>{d.expiry_date && <><br /><Expiry doc={d} /></>}</span></a></li>)}</ul>
}

/** Photos and documents of one record, with a button to add. `bare` leaves out the card, for use inside a list or dialog. */
export function Attachments({ table, id, bare }: { table: LinkTable; id: string; bare?: boolean }) {
  const { t, data } = useApp()
  const [adding, setAdding] = useState(false)
  const docs = data.documents.filter((d) => d.linked_table === table && d.linked_id === id && d.status === 'active').sort((a, b) => b.doc_date.localeCompare(a.doc_date) || b.created_at.localeCompare(a.created_at))
  const add = <Button kind="quiet" onClick={() => setAdding(true)}>+ {t('doc.add')}</Button>
  const form = adding && <DocumentForm link={{ table, id }} onClose={() => setAdding(false)} />
  if (bare) return <div>{docs.length > 0 && <DocumentList docs={docs} />}{add}{form}</div>
  return <Card title={t('nav.documents')} actions={add}>{docs.length === 0 ? <Empty>{t('doc.none_here')}</Empty> : <DocumentList docs={docs} />}{form}</Card>
}

function DocumentForm({ doc, link, onClose }: { doc?: FarmDocument; link?: { table: LinkTable; id: string }; onClose: () => void }) {
  const { t, actor, today, notify } = useApp()
  const { busy, error, run } = useAction(t)
  const input = useId()
  const [id] = useState(newId)
  const [file, setFile] = useState<PreparedFile | null>(null)
  const url = useUrl(file?.mime === 'image/jpeg' ? file.data : null, 'image/jpeg')
  const { f, set } = useForm({ title: doc?.title ?? '', kind: doc?.kind ?? ((link?.table === 'expenses' || link?.table === 'purchase_orders' ? 'receipt' : link ? 'photo' : 'permit') as FarmDocument['kind']), date: doc?.doc_date ?? today, expiry: doc?.expiry_date ?? '', notes: doc?.notes ?? '' })
  return <Sheet title={doc?.title ?? t('doc.add')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    const fields: c.DocumentInput = { title: f.title.trim() || t(`doc.kind.${f.kind}`), kind: f.kind, doc_date: read.date(f.date, t('doc.date')), expiry_date: f.expiry || null, notes: f.notes }
    if (doc) await c.editDocument(actor, doc.id, fields)
    else { if (!file) throw new AppError('file_needed'); await c.addDocument(actor, id, fields, link ?? null, file) }
    notify(t('act.saved'))
  }).then((ok) => ok && onClose()) }}>
    {!doc && <><div className="field"><label htmlFor={input}>{t('doc.file')}</label><input id={input} type="file" accept="image/*,application/pdf" aria-describedby={`${input}-h`} onChange={(e) => { const chosen = e.target.files?.[0]; setFile(null); if (chosen) void run(async () => setFile(await prepareFile(chosen))) }} /><p className="hint" id={`${input}-h`}>{t('doc.file_help')}</p></div>
      {url && <img className="preview" src={url} alt={t('doc.preview')} />}{file?.mime === 'application/pdf' && <Badge tone="good">PDF</Badge>}<Note>{t('doc.privacy')}</Note></>}
    <Select label={t('doc.kind')} value={f.kind} onChange={set('kind')} options={opt(DOCUMENT_KINDS, (k) => t(`doc.kind.${k}`))} />
    <TextField optional label={t('doc.title')} value={f.title} onChange={set('title')} />
    <div className="two"><TextField type="date" label={t('doc.date')} value={f.date} onChange={set('date')} />{(f.kind !== 'photo' && f.kind !== 'receipt' || f.expiry !== '') && <TextField type="date" optional label={t('doc.expiry')} value={f.expiry} onChange={set('expiry')} />}</div>
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

export function Documents() {
  const { t, data } = useApp()
  const can = useCan()
  const [kind, setKind] = useState<FarmDocument['kind'] | ''>('')
  const [adding, setAdding] = useState(false)
  const active = data.documents.filter((d) => d.status === 'active')
  const docs = active.filter((d) => !kind || d.kind === kind).sort((a, b) => (a.expiry_date ?? '9').localeCompare(b.expiry_date ?? '9') || b.doc_date.localeCompare(a.doc_date) || b.created_at.localeCompare(a.created_at))
  return <Page title={t('nav.documents')} actions={can('docs.manage') ? <Button kind="primary" onClick={() => setAdding(true)}>{t('doc.add')}</Button> : undefined}>
    <Card><p className="hint">{t('doc.intro')}</p>{active.length > 0 && <Select label={t('doc.kind')} value={kind} onChange={setKind} options={[['', t('doc.all')], ...opt(DOCUMENT_KINDS, (k) => t(`doc.kind.${k}`))]} />}
      {docs.length === 0 ? <Empty>{t('doc.none')}</Empty> : <DocumentList docs={docs.slice(0, 200)} />}</Card>
    {adding && <DocumentForm onClose={() => setAdding(false)} />}
  </Page>
}

function placeOf(d: FarmDocument, data: ReturnType<typeof useApp>['data']): string {
  const id = d.linked_id!
  const batch = d.linked_table === 'health_events' ? data.healthEvents.find((e) => e.id === id)?.batch_id : data.treatments.find((x) => x.id === id)?.batch_id
  return { flock_batches: `/flock/${id}`, health_events: `/health/${batch}`, treatment_records: `/health/${batch}`, expenses: '/finance', purchase_orders: `/order/${id}`, suppliers: `/supplier/${id}`, sales: `/sale/${id}`, tasks: `/task/${id}` }[d.linked_table!]
}
export function DocumentPage({ id }: { id: string }) {
  const { t, data, actor, notify, today } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'edit' | 'remove' | null>(null)
  const d = data.documents.find((x) => x.id === id)
  const file = useFile(id)
  const url = useUrl(file?.data, d?.mime ?? '')
  if (!d || d.status === 'void') return <Page title={t('nav.documents')} back="/documents"><Empty>{d ? t('doc.removed', { reason: d.void_reason }) : t('err.not_found')}</Empty></Page>
  const name = `${d.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'document'}.${d.mime === 'application/pdf' ? 'pdf' : 'jpg'}`
  const mine = can('docs.manage') || d.created_by === actor.userId
  const share = async () => {
    const shared = new File([file!.data!], name, { type: d.mime })
    try { if (navigator.canShare?.({ files: [shared] })) { await navigator.share({ files: [shared] }); return } } catch (e) { if (e instanceof DOMException && e.name === 'AbortError') return }
    download(shared, name)
    notify(t('doc.downloaded'))
  }
  return <Page title={d.title} back="/documents" actions={<>{url && <Button onClick={() => void run(share)}>{t('act.share')}</Button>}{mine && <Button onClick={() => setOpen('edit')}>{t('act.edit')}</Button>}{mine && <Button kind="quiet" onClick={() => setOpen('remove')}>{t('act.remove')}</Button>}</>}>
    {error && !open && <Note tone="warn">{error}</Note>}
    <Card>
      {url ? d.mime === 'image/jpeg' ? <img className="preview full" src={url} alt={d.title} /> : <p><a className="btn plain" href={url} target="_blank" rel="noreferrer">{t('doc.open_pdf')}</a></p>
        : file === null && <><p>{t('doc.not_here')}</p><Button kind="primary" disabled={busy} onClick={() => void run(() => fetchFile(actor.farmId, id))}>{t(busy ? 'app.loading' : 'doc.fetch', { size: Math.ceil(d.size_bytes / 1024) })}</Button></>}
      {file?.state === 'upload' && !data.farm.is_demo && <p className="hint">{t('doc.to_send')}</p>}
      {file?.state === 'failed' && <Note tone="warn">{t('doc.refused')} <Button kind="quiet" onClick={() => void retryFile(id)}>{t('doc.retry')}</Button></Note>}
      <dl className="facts">{([[t('doc.kind'), t(`doc.kind.${d.kind}`)], [t('doc.date'), date(d.doc_date)], [t('doc.expiry'), d.expiry_date && <>{date(d.expiry_date)} {d.expiry_date < today && <Expiry doc={d} />}</>], [t('doc.about'), d.linked_table && <a href={`#${placeOf(d, data)}`}>{t(`doc.link.${d.linked_table}`)}</a>], [t('f.notes'), d.notes]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </Card>
    {open === 'edit' && <DocumentForm doc={d} onClose={() => setOpen(null)} />}
    {open === 'remove' && <CorrectSheet title={t('act.remove')} label={t('act.remove')} note={t('doc.remove_note')} busy={busy} error={error} onClose={() => { setOpen(null); setError(null) }} onSave={(r) => run(() => c.removeDocument(actor, id, r)).then((ok) => { if (ok) go('/documents') })} />}
  </Page>
}
