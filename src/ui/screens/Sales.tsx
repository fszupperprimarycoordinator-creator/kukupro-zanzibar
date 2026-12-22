import { useState } from 'react'
import { errorText, go, read, useAction, useApp, useForm } from '../app-context'
import { Badge, Button, Card, Choice, CorrectSheet, DataTable, Empty, ErrorLine, FormFoot, LinkButton, Note, NumField, opt, Page, Select, Sheet, Stat, TextField, useDate, useMethods } from '../kit'
import { Attachments } from './Documents'
import * as c from '../../data/commands'
import { newId } from '../../data/db'
import { invoiceTotal, lineTotal, saleBalance } from '../../domain/finance'
import { liveBirds } from '../../domain/flock'
import { stockOnHand } from '../../domain/inventory'
import { formatInt, formatQty, formatTzs, parseNumber, toMilli } from '../../domain/units'
import { heldByFlock, restrictionOn } from '../../domain/health'
import { AppError } from '../../domain/errors'
import { PRODUCTS, type Buyer, type Payment, type Sale } from '../../domain/schemas'
import { receiptText } from '../../reports/build'
import { download, receiptPdf } from '../../reports/export'

function Status({ sale }: { sale: Sale }) {
  const { t, data } = useApp()
  if (sale.status === 'void') return <Badge>{t('sale.voided')}</Badge>
  const b = saleBalance(sale, data.payments)
  return b > 0 ? <Badge tone="warn">{t('sale.part', { amount: formatInt(b) })}</Badge> : <Badge tone="good">{t('sale.paid_status')}</Badge>
}
export function Sales() {
  const { t, data } = useApp()
  const date = useDate()
  const [buyer, setBuyer] = useState<Buyer | 'new' | null>(null)
  const sales = [...data.sales].sort((a, b) => b.sale_date.localeCompare(a.sale_date) || b.created_at.localeCompare(a.created_at))
  const owed = (id: string) => sales.filter((s) => s.buyer_id === id).reduce((a, s) => a + saleBalance(s, data.payments), 0)
  return <Page title={t('nav.sales')} actions={<LinkButton kind="primary" to="/sale/new">{t('sale.new')}</LinkButton>}>
    <dl className="stats"><Stat label={t('sale.owed')} value={formatInt(sales.reduce((a, s) => a + saleBalance(s, data.payments), 0))} sub="TZS" /></dl>
    <Card>{sales.length === 0 ? <Empty>{t('sale.none')}</Empty> : <ul className="list">{sales.slice(0, 100).map((s) => <li key={s.id}><a className="item" href={`#/sale/${s.id}`}><span><strong className={s.status === 'void' ? 'struck' : ''}>{data.buyers.find((b) => b.id === s.buyer_id)?.name ?? t('sale.walk_in')}</strong><br /><span className="hint">{date(s.sale_date)} · {data.saleItems.filter((i) => i.sale_id === s.id).map((i) => t(`prod.${i.product}`)).join(', ')}</span></span><span className="end">{formatInt(s.total_tzs)}<br /><Status sale={s} /></span></a></li>)}</ul>}</Card>
    <Card title={t('sale.buyers')} actions={<Button kind="quiet" onClick={() => setBuyer('new')}>+ {t('sale.new_buyer')}</Button>}>{data.buyers.length === 0 ? <Empty>{t('sale.no_buyers')}</Empty> : <ul className="list">{data.buyers.map((b) => <li key={b.id}><button className="item" onClick={() => setBuyer(b)}><span><strong>{b.name}</strong><br /><span className="hint">{[t(`bk.${b.kind}`), b.area, b.phone].filter(Boolean).join(' · ')}</span></span><span className="end">{owed(b.id) > 0 && <Badge tone="warn">{t('sale.part', { amount: formatInt(owed(b.id)) })}</Badge>}</span></button></li>)}</ul>}</Card>
    {buyer && <BuyerForm buyer={buyer === 'new' ? null : buyer} onClose={() => setBuyer(null)} />}
  </Page>
}
function BuyerForm({ buyer, onClose }: { buyer: Buyer | null; onClose: (id?: string) => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ name: buyer?.name ?? '', kind: buyer?.kind ?? 'individual', phone: buyer?.phone ?? '', area: buyer?.area ?? '', notes: buyer?.notes ?? '' })
  return <Sheet title={buyer?.name ?? t('sale.new_buyer')} onClose={() => onClose()}><form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void run(async () => { const id = await c.saveBuyer(actor, buyer?.id ?? null, { name: read.text(f.name, t('f.name')), kind: f.kind, phone: f.phone, area: f.area, notes: f.notes, active: true }); onClose(id) }) }}>
    <TextField label={t('f.name')} value={f.name} onChange={set('name')} /><Select label={t('buyer.type')} value={f.kind} onChange={set('kind')} options={opt(['hotel', 'restaurant', 'shop', 'wholesaler', 'supermarket', 'individual', 'other'] as const, (k) => t(`bk.${k}`))} />
    <div className="two"><TextField type="tel" optional label={t('f.phone')} value={f.phone} onChange={set('phone')} /><TextField optional label={t('buyer.area')} value={f.area} onChange={set('area')} /></div><TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={() => onClose()} busy={busy} error={error} />
  </form></Sheet>
}

type Line = { product: (typeof PRODUCTS)[number]; batch: string; qty: string; birds: string; unit: 'bird' | 'kg' | 'tray' | 'egg' | 'bag' | 'piece'; perTray: string; price: string; discount: string; description: string }
const UNITS_FOR: Record<Line['product'], Line['unit'][]> = { live_bird: ['bird', 'kg'], dressed_bird: ['bird', 'kg'], spent_hen: ['bird', 'kg'], eggs: ['tray', 'egg'], manure: ['bag', 'kg'], other: ['piece', 'kg'] }
const isBird = (p: Line['product']) => p === 'live_bird' || p === 'dressed_bird' || p === 'spent_hen'

export function NewSale({ batchId }: { batchId?: string }) {
  const { t, lang, data, actor, today, notify } = useApp()
  const methods = useMethods()
  const { busy, error, run } = useAction(t)
  const [id] = useState(newId)
  const [addBuyer, setAddBuyer] = useState(false)
  const active = data.batches.filter((b) => b.status === 'active')
  const eggs = data.items.find((i) => i.category === 'produce')
  const blank = (): Line => ({ product: batchId ? 'live_bird' : 'eggs', batch: batchId ?? active[0]?.id ?? '', qty: '', birds: '', unit: batchId ? 'bird' : 'tray', perTray: eggs?.pack_size_milli ? formatQty(eggs.pack_size_milli) : '30', price: '', discount: '', description: '' })
  const { f, set } = useForm({ lines: [blank()], buyer: '', date: today, due: '', charges: '', paid: null as string | null, method: 'cash' as Payment['method'], reference: '', delivery: '', notes: '', override: '' })
  const change = (i: number, patch: Partial<Line>) => set('lines')(f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const n = (s: string) => parseNumber(s || '0') ?? 0
  const total = invoiceTotal(f.lines.map((l) => lineTotal(toMilli(n(l.qty)), n(l.price), n(l.discount))), n(f.charges))
  const paid = f.paid ?? String(total)
  const unitLabel = (u: Line['unit']) => (u === 'tray' ? eggs?.pack_name || t('default.tray') : t(`unit.${u}`))
  const mayOverride = data.farm.withdrawal_policy === 'warn'
  const restrictions = [...new Set(f.lines.filter((l) => isBird(l.product) && l.batch).map((l) => l.batch))].flatMap((b) => {
    const r = restrictionOn(b, 'meat', f.date, data)
    return r ? [errorText(c.restrictionError(r, active.find((x) => x.id === b)?.code ?? ''), t, lang)] : []
  })
  const eggStock = eggs ? stockOnHand(data.stock.filter((m) => m.item_id === eggs.id)) : 0
  const heldTotal = heldByFlock(data).reduce((s, h) => s + h.milli, 0)
  const safeEggs = Math.max(0, eggStock - heldTotal)
  const eggsWanted = f.lines.reduce((s, l) => s + (l.product === 'eggs' ? toMilli(n(l.qty)) * (l.unit === 'tray' ? n(l.perTray) : 1) : 0), 0)
  if (heldTotal > 0 && eggsWanted > safeEggs && eggsWanted <= eggStock) restrictions.push(t('err.withdrawal_eggs', { available: formatQty(safeEggs), held: formatQty(heldTotal) }))
  const save = () => run(async () => {
    const lines = f.lines.map((l): c.SaleLineInput => {
      const quantityMilli = read.milli(l.qty, t('f.quantity'))
      const birds = isBird(l.product) ? (l.unit === 'bird' ? read.int(l.qty, t('f.quantity')) : read.int(l.birds, t('sale.birds'))) : 0
      return { product: l.product, description: l.description, batchId: isBird(l.product) ? l.batch || null : null, quantityMilli, unit: unitLabel(l.unit), eggsPerUnit: l.product === 'eggs' ? (l.unit === 'tray' ? read.int(l.perTray, t('sale.eggs_per_tray')) : 1) : null, birds, unitPrice: read.int(l.price, t('f.price')), discount: read.int(l.discount, t('sale.discount'), 0) }
    })
    if (total <= 0) throw new AppError('amount_required')
    await c.createSale(actor, { id, buyerId: f.buyer || null, date: read.date(f.date, t('f.date')), dueDate: f.due || null, lines, charges: read.int(f.charges, t('sale.charges'), 0), paid: read.int(paid, t('sale.paid'), 0), method: f.method, reference: f.reference, delivery: f.delivery, notes: f.notes, withdrawalReason: f.override })
    notify(t('act.saved'))
    go(`/sale/${id}`)
  })
  return <Page title={t('sale.new')} back="/sales"><form onSubmit={(e) => { e.preventDefault(); void save() }}>
    {f.lines.map((l, i) => <Card key={i}>
      <Select label={t('sale.product')} value={l.product} onChange={(v) => change(i, { product: v, unit: UNITS_FOR[v][0]! })} options={opt(PRODUCTS, (p) => t(`prod.${p}`))} />
      {isBird(l.product) && <Select label={t('f.batch')} value={l.batch} onChange={(v) => change(i, { batch: v })} options={active.length ? active.map((b) => [b.id, `${b.code} (${formatInt(liveBirds(data.birds.filter((m) => m.batch_id === b.id)))})`] as const) : [['', t('f.none')]]} />}
      {l.product === 'eggs' && eggs && <p className="hint">{t('stock.on_hand')}: {formatQty(eggStock)} {t('unit.egg')}{heldTotal > 0 && ` · ${t('sale.eggs_safe', { n: formatQty(safeEggs) })}`}</p>}
      {l.product === 'other' && <TextField label={t('f.description')} value={l.description} onChange={(v) => change(i, { description: v })} />}
      <Choice label={t('sale.sold_by')} value={l.unit} onChange={(v) => change(i, { unit: v })} options={opt(UNITS_FOR[l.product], unitLabel)} />
      <div className="two"><NumField decimal label={`${t('f.quantity')} (${unitLabel(l.unit)})`} value={l.qty} onChange={(v) => change(i, { qty: v })} />{isBird(l.product) && l.unit === 'kg' && <NumField label={t('sale.birds')} value={l.birds} onChange={(v) => change(i, { birds: v })} />}{l.unit === 'tray' && <NumField label={t('sale.eggs_per_tray')} value={l.perTray} onChange={(v) => change(i, { perTray: v })} />}<NumField label={t('f.price')} value={l.price} onChange={(v) => change(i, { price: v })} /><NumField optional label={t('sale.discount')} value={l.discount} onChange={(v) => change(i, { discount: v })} /></div>
      {f.lines.length > 1 && <div><Button kind="quiet" onClick={() => set('lines')(f.lines.filter((_, j) => j !== i))}>{t('act.remove')}</Button></div>}
    </Card>)}
    <div><Button onClick={() => set('lines')([...f.lines, blank()])}>+ {t('sale.add_line')}</Button></div>
    <Card>
      <div className="two"><Select label={t('sale.buyer')} value={f.buyer} onChange={set('buyer')} options={[['', t('sale.walk_in')], ...data.buyers.filter((b) => b.active).map((b) => [b.id, b.name] as const)]} /><TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /></div>
      <div><Button kind="quiet" onClick={() => setAddBuyer(true)}>+ {t('sale.new_buyer')}</Button></div>
      <details><summary>{t('sale.delivery')}</summary><div className="stack"><NumField optional label={t('sale.charges')} value={f.charges} onChange={set('charges')} /><TextField optional label={t('sale.delivery')} value={f.delivery} onChange={set('delivery')} /></div></details>
      <dl className="money-lines"><div className="sum"><dt>{t('sale.total')}</dt><dd>{formatTzs(total)}</dd></div></dl>
      <div className="two"><NumField label={t('sale.paid')} value={paid} onChange={set('paid')} />{n(paid) > 0 && <Select label={t('f.method')} value={f.method} onChange={set('method')} options={methods} />}{n(paid) < total && <TextField type="date" optional label={t('sale.due')} value={f.due} onChange={set('due')} />}</div>
      {n(paid) > 0 && f.method !== 'cash' && <TextField optional label={t('f.reference')} value={f.reference} onChange={set('reference')} />}
      <p className="hint">{t('sale.payments_note')}</p>{restrictions.length > 0 && <div className="stack" role="alert">{restrictions.map((r) => <Note key={r} tone="warn">{r}</Note>)}{mayOverride ? <TextField label={t('sale.override')} hint={t('sale.override_help')} value={f.override} onChange={set('override')} /> : <p className="hint">{t('sale.blocked')}</p>}</div>}<ErrorLine text={error} /><Button type="submit" kind="primary" wide disabled={busy || (restrictions.length > 0 && !mayOverride)}>{busy ? t('act.saving') : t('act.save')}</Button>
    </Card></form>
    {addBuyer && <BuyerForm buyer={null} onClose={(b) => { if (b) set('buyer')(b); setAddBuyer(false) }} />}
  </Page>
}

export function SalePage({ id }: { id: string }) {
  const { t, lang, data, actor, notify } = useApp()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'pay' | 'void' | null>(null)
  const sale = data.sales.find((s) => s.id === id)
  if (!sale) return <Page title={t('nav.sales')} back="/sales"><Empty>{t('err.not_found')}</Empty></Page>
  const payments = data.payments.filter((p) => p.sale_id === id)
  const balance = saleBalance(sale, payments)
  const receipt = { farm: data.farm, sale, lines: data.saleItems.filter((i) => i.sale_id === id), buyer: data.buyers.find((b) => b.id === sale.buyer_id) ?? null, payments }
  const text = receiptText(receipt, t, lang)
  const share = async () => {
    try { if (navigator.share) { await navigator.share({ text }); return } } catch (e) { if (e instanceof DOMException && e.name === 'AbortError') return }
    await navigator.clipboard.writeText(text)
    notify(t('act.copied'))
  }
  return <Page title={`${t('sale.receipt')} ${sale.receipt_no}`} back="/sales" actions={<Status sale={sale} />}>
    <pre className="receipt">{text}</pre>
    <div className="row">{balance > 0 && <Button kind="primary" onClick={() => setOpen('pay')}>{t('sale.add_payment')}</Button>}<Button onClick={() => void run(share)}>{t('act.share')}</Button><Button onClick={() => void run(async () => download(await receiptPdf(receipt, t, lang), `receipt-${sale.receipt_no}.pdf`))}>{t('act.pdf')}</Button>{sale.status === 'final' && <Button kind="quiet" onClick={() => setOpen('void')}>{t('sale.void')}</Button>}</div>
    {!open && <ErrorLine text={error} />}
    {sale.status === 'void' && <Note>{t('sale.voided')}: {sale.void_reason}</Note>}
    {sale.withdrawal_note && <Note tone="warn">{t('sale.overridden')}: {sale.withdrawal_note}</Note>}
    {payments.length > 0 && <Card title={t('sale.payments')}><DataTable label={t('sale.payments')} head={[{ title: t('f.date') }, { title: t('f.method') }, { title: 'TZS', num: true }]} rows={payments.sort((a, b) => a.payment_date.localeCompare(b.payment_date)).map((p) => [date(p.payment_date), `${p.reverses_id ? `${t('sale.refund')} · ` : ''}${t(`method.${p.method}`)}${p.reference ? ` · ${p.reference}` : ''}`, `${p.reverses_id ? '−' : ''}${formatInt(p.amount_tzs)}`])} /></Card>}
    <Attachments table="sales" id={id} />
    {open === 'pay' && <PayForm balance={balance} title={t('sale.add_payment')} onClose={() => setOpen(null)} onSave={(p) => c.payForSale(actor, id, p.amount, p.date, p.method, p.reference)} />}
    {open === 'void' && <CorrectSheet title={t('sale.void')} label={t('sale.void')} note={t('sale.void_note')} busy={busy} error={error} onClose={() => { setOpen(null); setError(null) }} onSave={(r) => run(() => c.voidSale(actor, id, r)).then((ok) => { if (ok) setOpen(null) })} />}
  </Page>
}
export function PayForm(p: { balance: number; title: string; note?: string; onClose: () => void; onSave: (v: { amount: number; date: string; method: Payment['method']; reference: string }) => Promise<unknown> }) {
  const { t, today } = useApp()
  const methods = useMethods()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ amount: p.balance > 0 ? String(p.balance) : '', date: today, method: 'cash' as Payment['method'], reference: '' })
  return <Sheet title={p.title} onClose={p.onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => p.onSave({ amount: read.int(f.amount, t('f.amount')), date: read.date(f.date, t('f.date')), method: f.method, reference: f.reference })).then((ok) => ok && p.onClose()) }}>{p.note && <Note>{p.note}</Note>}<div className="two"><NumField label={t('f.amount')} value={f.amount} onChange={set('amount')} /><TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /></div><Select label={t('f.method')} value={f.method} onChange={set('method')} options={methods} /><TextField optional label={t('f.reference')} value={f.reference} onChange={set('reference')} /><FormFoot onCancel={p.onClose} busy={busy} error={error} /></form></Sheet>
}
