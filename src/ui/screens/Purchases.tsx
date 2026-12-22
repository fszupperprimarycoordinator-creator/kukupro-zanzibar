import { useState } from 'react'
import { go, read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Check, Choice, CorrectSheet, DataTable, Empty, FormFoot, LinkButton, Note, NumField, opt, Page, Select, Sheet, Stat, TextField, useDate, useMethods } from '../kit'
import { PayForm } from './Sales'
import { Arrival } from './Flocks'
import { Attachments } from './Documents'
import * as c from '../../data/commands'
import { newId } from '../../data/db'
import { AppError } from '../../domain/errors'
import { accounts, orderLineTotal, orderProgress, orderState, orderTotal, type Bill, type OrderState } from '../../domain/purchasing'
import { depositUse } from '../../domain/finance'
import { formatInt, formatQty, parseNumber, toMilli } from '../../domain/units'
import { orderText } from '../../reports/build'
import { SUPPLIES, type OrderLine, type Payment, type PurchaseOrder, type Supplier } from '../../domain/schemas'

const plain = (milli: number) => String(milli / 1000)
const tones: Record<OrderState, 'plain' | 'good' | 'warn'> = { draft: 'plain', waiting: 'warn', part: 'warn', received: 'good', closed: 'plain', cancelled: 'plain' }
function State({ order }: { order: PurchaseOrder }) {
  const { t, data } = useApp()
  const s = orderState(order, data)
  return <Badge tone={tones[s]}>{t(`po.state.${s}`)}</Badge>
}
const lineName = (l: OrderLine, d: ReturnType<typeof useApp>['data']) => d.items.find((i) => i.id === l.item_id)?.name ?? d.batches.find((b) => b.id === l.batch_id)?.code ?? ''
function OrderList({ orders }: { orders: PurchaseOrder[] }) {
  const { t, data } = useApp()
  const date = useDate()
  return <ul className="list">{orders.map((o) => <li key={o.id}><a className="item" href={`#/order/${o.id}`}><span><strong>{data.suppliers.find((s) => s.id === o.supplier_id)?.name}</strong><br /><span className="hint">{o.order_no} · {o.lines.map((l) => lineName(l, data)).join(', ')}{o.expected_date && o.status === 'ordered' && ` · ${t('po.expected')}: ${date(o.expected_date)}`}</span></span><span className="end"><State order={o} /></span></a></li>)}</ul>
}

export function Purchases() {
  const { t, data, today } = useApp()
  const can = useCan()
  const [adding, setAdding] = useState(false)
  const all = accounts(data, today)
  const of = (id: string | null) => all.find((a) => a.supplierId === id)
  const rank: Record<OrderState, number> = { draft: 0, part: 1, waiting: 1, received: 2, closed: 2, cancelled: 2 }
  const orders = [...data.orders].sort((a, b) => rank[orderState(a, data)] - rank[orderState(b, data)] || b.order_date.localeCompare(a.order_date) || b.created_at.localeCompare(a.created_at))
  const suppliers = [...data.suppliers].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
  const none = of(null)
  return <Page title={t('nav.purchases')} actions={data.suppliers.some((s) => s.active) ? <LinkButton kind="primary" to="/order/new">{t('po.new')}</LinkButton> : undefined}>
    <dl className="stats"><Stat label={t('po.owed')} value={formatInt(all.reduce((s, a) => s + a.owed, 0))} sub="TZS" help={can('finance') ? undefined : t('po.stock_only')} /><Stat label={t('po.overdue')} value={formatInt(all.reduce((s, a) => s + a.overdue, 0))} sub="TZS" /></dl>
    <Card title={t('sup.title')} actions={<Button kind="quiet" onClick={() => setAdding(true)}>+ {t('sup.new')}</Button>}>
      {suppliers.length === 0 && <Empty>{t('sup.none')}</Empty>}
      <ul className="list">{suppliers.map((s) => <li key={s.id}><a className="item" href={`#/supplier/${s.id}`}><span><strong>{s.name}</strong><br /><span className="hint">{[...s.supplies.map((x) => t(`sup.${x}`)), s.area, !s.active && t('gr.off')].filter(Boolean).join(' · ')}</span></span><span className="end">{(of(s.id)?.owed ?? 0) > 0 && <Badge tone={of(s.id)!.overdue > 0 ? 'bad' : 'warn'}>{t('po.owe', { amount: formatInt(of(s.id)!.owed) })}</Badge>}</span></a></li>)}
        {none && none.owed > 0 && <li><a className="item" href="#/supplier/none"><strong>{t('sup.unnamed')}</strong><span className="end"><Badge tone={none.overdue > 0 ? 'bad' : 'warn'}>{t('po.owe', { amount: formatInt(none.owed) })}</Badge></span></a></li>}</ul></Card>
    <Card title={t('po.title')}>{orders.length === 0 ? <Empty>{t(data.suppliers.length ? 'po.none' : 'po.supplier_first')}</Empty> : <OrderList orders={orders.slice(0, 100)} />}</Card>
    {adding && <SupplierForm onClose={(id) => { setAdding(false); if (id) go(`/supplier/${id}`) }} />}
  </Page>
}

function SupplierForm({ supplier, onClose }: { supplier?: Supplier; onClose: (id?: string) => void }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ name: supplier?.name ?? '', supplies: supplier?.supplies ?? [], phone: supplier?.phone ?? '', area: supplier?.area ?? '', terms: supplier?.terms ?? '', source: supplier?.source ?? '', checked: supplier?.checked_on ?? '', notes: supplier?.notes ?? '', active: supplier?.active ?? true })
  return <Sheet title={supplier?.name ?? t('sup.new')} onClose={() => onClose()}><form onSubmit={(e) => { e.preventDefault(); void run(async () => onClose(await c.saveSupplier(actor, supplier?.id ?? null, { name: read.text(f.name, t('f.name')), supplies: f.supplies, phone: f.phone, area: f.area, terms: f.terms, source: f.source, checked_on: f.checked || null, notes: f.notes, active: f.active }))) }}>
    <TextField label={t('f.name')} value={f.name} onChange={set('name')} />
    <fieldset><legend>{t('sup.supplies')}</legend>{SUPPLIES.map((x) => <Check key={x} label={t(`sup.${x}`)} value={f.supplies.includes(x)} onChange={(on) => set('supplies')(SUPPLIES.filter((y) => (y === x ? on : f.supplies.includes(y))))} />)}</fieldset>
    <div className="two"><TextField type="tel" optional label={t('f.phone')} value={f.phone} onChange={set('phone')} /><TextField optional label={t('buyer.area')} value={f.area} onChange={set('area')} /></div>
    <TextField optional label={t('po.terms')} hint={t('po.terms_help')} value={f.terms} onChange={set('terms')} />
    <div className="two"><TextField optional label={t('sup.source')} hint={t('sup.source_help')} value={f.source} onChange={set('source')} /><TextField type="date" max={today} optional label={t('sup.checked')} value={f.checked} onChange={set('checked')} /></div>
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />{supplier && <Check label={t('gr.active')} value={f.active} onChange={set('active')} />}
    <FormFoot onCancel={() => onClose()} busy={busy} error={error} />
  </form></Sheet>
}

/** Supplier for a purchase entered without an order: from the list, another name, or none. */
export function SupplierField({ id, name, onId, onName }: { id: string; name: string; onId: (v: string) => void; onName: (v: string) => void }) {
  const { t, data } = useApp()
  const listed = data.suppliers.filter((s) => s.active || s.id === id)
  if (listed.length === 0) return <TextField optional label={t('f.supplier')} value={name} onChange={onName} />
  return <><Select optional label={t('f.supplier')} value={id} onChange={onId} options={[['', t('f.none')], ...listed.map((s) => [s.id, s.name] as const), ['other', t('sup.other_name')]]} />{id === 'other' && <TextField label={t('sup.other_name')} value={name} onChange={onName} />}</>
}
export const pickedSupplier = (id: string, name: string, all: readonly Supplier[]) => { const s = all.find((x) => x.id === id); return { supplierId: s?.id ?? null, supplier: s?.name ?? (id === 'other' || !all.some((x) => x.active) ? name : '') } }

export function SupplierPage({ id }: { id: string }) {
  const { t, data, today, actor } = useApp()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'edit' | 'pay' | Bill | { fix: Payment } | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const s = data.suppliers.find((x) => x.id === id)
  if (!s && id !== 'none') return <Page title={t('sup.title')} back="/purchases"><Empty>{t('err.not_found')}</Empty></Page>
  const a = accounts(data, today).find((x) => x.supplierId === (s?.id ?? null)) ?? { bills: [] as Bill[], owed: 0, overdue: 0, advance: 0 }
  // Without a supplier only what is still owed matters here; the rest is in Finance.
  const list = a.bills.filter((b) => s || b.balance > 0).sort((x, y) => Number(y.balance > 0) - Number(x.balance > 0) || y.expense.expense_date.localeCompare(x.expense.expense_date)).slice(0, 100)
  const orders = data.orders.filter((o) => o.supplier_id === id).sort((x, y) => y.order_date.localeCompare(x.order_date))
  const mine = new Map(a.bills.map((b) => [b.expense.id, b]))
  const undone = new Set(data.payments.map((p) => p.reverses_id))
  const payments = data.payments.filter((p) => !p.reverses_id && ((p.expense_id && mine.has(p.expense_id)) || orders.some((o) => o.id === p.order_id))).sort((x, y) => y.payment_date.localeCompare(x.payment_date) || y.created_at.localeCompare(x.created_at)).slice(0, 100)
  return <Page title={s?.name ?? t('sup.unnamed')} back="/purchases" actions={s && <>{s.active && <LinkButton kind="primary" to={`/order/new/${id}`}>{t('po.new')}</LinkButton>}{a.owed > 0 && <Button onClick={() => setOpen('pay')}>{t('sup.pay')}</Button>}<Button onClick={() => setOpen('edit')}>{t('act.edit')}</Button></>}>
    <dl className="stats"><Stat label={t('po.owed')} value={formatInt(a.owed)} sub="TZS" />{a.advance > 0 && <Stat label={t('po.advance')} value={formatInt(a.advance)} sub="TZS" />}{a.overdue > 0 && <Stat label={t('po.overdue')} value={formatInt(a.overdue)} sub="TZS" />}</dl>
    {s ? <Card><dl className="facts">{([[t('sup.supplies'), s.supplies.map((x) => t(`sup.${x}`)).join(', ')], [t('f.phone'), s.phone && <a href={`tel:${s.phone.replace(/[^+\d]/g, '')}`}>{s.phone}</a>], [t('buyer.area'), s.area], [t('po.terms'), s.terms], [t('sup.source'), [s.source, s.checked_on && date(s.checked_on)].filter(Boolean).join(', ')], [t('f.notes'), s.notes]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Card> : <Note>{t('sup.unnamed_note')}</Note>}
    {orders.length > 0 && <Card title={t('po.title')}><OrderList orders={orders} /></Card>}
    <Card title={t('sup.purchases')}>{list.length === 0 ? <Empty>{t('sup.no_purchases')}</Empty> : <ul className="list">{list.map((b) => <li key={b.expense.id}><div className="item"><span><strong>{b.expense.description || t(`ec.${b.expense.category}`)}</strong><br /><span className="hint">{[date(b.expense.expense_date), !s && b.expense.supplier, b.balance > 0 && b.expense.due_date && `${t('po.due')}: ${date(b.expense.due_date)}`].filter(Boolean).join(' · ')}</span></span><span className="end">{formatInt(b.expense.amount_tzs)}<br />{b.balance > 0 ? <Button kind="quiet" onClick={() => setOpen(b)}>{t('fin.unpaid', { amount: formatInt(b.balance) })} · {t('fin.pay')}</Button> : <Badge tone="good">{t('sale.paid_status')}</Badge>}</span></div></li>)}</ul>}</Card>
    {payments.length > 0 && s && <Card title={t('sup.payments')}><DataTable label={t('sup.payments')} head={[{ title: t('f.date') }, { title: t('f.amount'), num: true }, { title: t('f.notes') }, { title: t('f.action') }]} rows={payments.map((p) => {
      const gone = undone.has(p.id)
      return [date(p.payment_date), <span className={gone ? 'struck' : ''}>{formatInt(p.amount_tzs)}</span>, [t(`method.${p.method}`), p.reference, p.order_id ? `${t(p.direction === 'out' ? 'po.deposit' : 'po.refund')} ${orders.find((o) => o.id === p.order_id)!.order_no}` : mine.get(p.expense_id!)!.expense.description].filter(Boolean).join(' · '), gone ? <Badge>{t('mv.corrected')}</Badge> : <Button kind="quiet" label={`${t('act.correct')}: ${formatInt(p.amount_tzs)}`} onClick={() => setOpen({ fix: p })}>{t('act.correct')}</Button>]
    })} /></Card>}
    {s && <Attachments table="suppliers" id={id} />}
    {open === 'edit' && <SupplierForm supplier={s} onClose={close} />}
    {open === 'pay' && <PayForm title={t('sup.pay')} balance={a.owed} note={t('sup.pay_note')} onClose={close} onSave={(v) => c.paySupplier(actor, { supplierId: id, ...v })} />}
    {open && typeof open === 'object' && 'balance' in open && <PayForm title={t('fin.pay')} balance={open.balance} onClose={close} onSave={(v) => c.payExpense(actor, open.expense.id, v.amount, v.date, v.method, v.reference)} />}
    {open && typeof open === 'object' && 'fix' in open && <CorrectSheet title={t('act.correct')} note={t('sup.fix_payment')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.reversePayment(actor, open.fix.id, r)).then((ok) => { if (ok) close() })} />}
  </Page>
}

// ---------------------------------------------------------------- orders

type Draft = { key: string; what: string; qty: string; unit: 'pack' | 'base'; price: string }
/** `from` is what the order starts with: a supplier, stock item, planned flock, a draft to edit, or an order to copy. */
export function OrderForm({ from, edit }: { from?: string; edit?: boolean }) {
  const { t, data, actor, today, notify } = useApp()
  const can = useCan()
  const { busy, error, run } = useAction(t)
  const source = data.orders.find((o) => o.id === from)
  const editing = edit && source?.status === 'draft' ? source : undefined
  const flock = data.batches.find((b) => b.id === from)
  const suppliers = data.suppliers.filter((s) => s.active || s.id === source?.supplier_id)
  const flocks = data.batches.filter((b) => b.status === 'planned')
  const items = data.items.filter((i) => i.active && i.category !== 'produce')
  const [id] = useState(() => editing?.id ?? newId())
  const blank = (what = ''): Draft => { const b = data.batches.find((x) => x.id === what); return { key: newId(), what, qty: b ? String(b.birds_ordered + b.extra_birds) : '', unit: 'pack', price: '' } }
  const { f, set } = useForm(() => ({
    kind: (source?.kind ?? (flock ? 'chicks' : 'stock')) as PurchaseOrder['kind'], supplier: source?.supplier_id ?? suppliers.find((s) => s.id === from)?.id ?? '', date: editing?.order_date ?? today, expected: editing?.expected_date ?? '',
    terms: source?.terms ?? suppliers.find((s) => s.id === from)?.terms ?? '', notes: source?.notes ?? '', ordered: !editing,
    lines: source ? source.lines.map((l): Draft => ({ key: l.id, what: l.item_id ?? l.batch_id!, qty: plain(l.quantity_milli), unit: l.unit_milli === 1000 ? 'base' : 'pack', price: l.unit_price_tzs === null ? '' : String(l.unit_price_tzs) })) : [blank(flock?.id ?? items.find((i) => i.id === from)?.id)],
  }))
  const change = (i: number, patch: Partial<Draft>) => set('lines')(f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const unitOf = (l: Draft) => {
    const item = items.find((x) => x.id === l.what)
    return item?.pack_size_milli && l.unit === 'pack' ? { unit: item.pack_name || t('po.pack'), milli: item.pack_size_milli } : { unit: f.kind === 'chicks' ? t('unit.bird') : item ? t(`unit.${item.base_unit}`) : '', milli: 1000 }
  }
  const preview = orderTotal(f.lines.map((l) => ({ id: l.key, item_id: null, batch_id: null, quantity_milli: toMilli(parseNumber(l.qty) ?? 0), unit: '', unit_milli: 1000, unit_price_tzs: l.price.trim() ? parseNumber(l.price) ?? 0 : null })))
  const save = () => run(async () => {
    const lines = f.lines.map((l): OrderLine => {
      const u = unitOf(l)
      const what = read.text(l.what, t(f.kind === 'chicks' ? 'f.batch' : 'rc.item'))
      const qty = f.kind === 'chicks' ? toMilli(read.int(l.qty, t('po.birds'))) : read.milli(l.qty, t('f.quantity'))
      if (qty <= 0) throw new AppError('number', { field: t('f.quantity') })
      return { id: l.key, item_id: f.kind === 'stock' ? what : null, batch_id: f.kind === 'chicks' ? what : null, quantity_milli: qty, unit: u.unit, unit_milli: u.milli, unit_price_tzs: read.optionalInt(l.price, t('f.price')) }
    })
    // A copy must not share line ids with the original.
    await c.saveOrder(actor, id, { supplier_id: read.text(f.supplier, t('f.supplier')), kind: f.kind, order_date: read.date(f.date, t('po.date')), expected_date: f.expected || null, terms: f.terms, notes: f.notes, lines: source && !editing ? lines.map((l) => ({ ...l, id: newId() })) : lines }, f.ordered)
    notify(t('act.saved'))
    go(`/order/${id}`)
  })
  if (suppliers.length === 0) return <Page title={t('po.new')} back="/purchases"><Empty action={<LinkButton to="/purchases">{t('nav.purchases')}</LinkButton>}>{t('po.supplier_first')}</Empty></Page>
  return <Page title={editing ? editing.order_no : t('po.new')} back={editing ? `/order/${editing.id}` : '/purchases'}><form onSubmit={(e) => { e.preventDefault(); void save() }}>
    <Card>
      <Note>{t('po.note')}</Note>
      {can('finance') && !source && flocks.length > 0 && <Choice label={t('po.kind')} value={f.kind} onChange={(k) => { set('kind')(k); set('lines')([blank()]) }} options={opt(['stock', 'chicks'] as const, (k) => t(`po.kind.${k}`))} />}
      <Select label={t('f.supplier')} value={f.supplier} onChange={(v) => { set('supplier')(v); if (!f.terms) set('terms')(suppliers.find((s) => s.id === v)?.terms ?? '') }} options={[['', t('po.choose')], ...suppliers.map((s) => [s.id, s.name] as const)]} />
      <div className="two"><TextField type="date" max={today} label={t('po.date')} value={f.date} onChange={set('date')} /><TextField type="date" optional label={t('po.expected')} value={f.expected} onChange={set('expected')} /></div>
    </Card>
    {f.lines.map((l, i) => {
      const item = items.find((x) => x.id === l.what)
      return <Card key={l.key} title={t('po.line', { n: i + 1 })} actions={f.lines.length > 1 && <Button kind="quiet" label={`${t('act.remove')}: ${t('po.line', { n: i + 1 })}`} onClick={() => set('lines')(f.lines.filter((_, j) => j !== i))}>{t('act.remove')}</Button>}>
        {f.kind === 'chicks' ? <Select label={t('f.batch')} value={l.what} onChange={(v) => change(i, { what: v, qty: blank(v).qty })} options={[['', t('po.choose')], ...flocks.map((b) => [b.id, `${b.code} (${t(`grp.${b.production_group}`)})`] as const)]} />
          : <Select label={t('rc.item')} value={l.what} onChange={(v) => change(i, { what: v })} options={[['', t('po.choose')], ...items.map((x) => [x.id, x.name] as const)]} />}
        <NumField decimal={f.kind === 'stock'} label={f.kind === 'chicks' ? t('po.birds') : t('f.quantity')} value={l.qty} onChange={(v) => change(i, { qty: v })} />
        {item?.pack_size_milli && <Choice label={t('f.unit')} value={l.unit} onChange={(v) => change(i, { unit: v })} options={[['pack', `${item.pack_name} (${formatQty(item.pack_size_milli)} ${t(`unit.${item.base_unit}`)})`], ['base', t(`unit.${item.base_unit}`)]]} />}
        <NumField optional label={t('po.price', { unit: unitOf(l).unit || t('po.unit') })} hint={t('po.price_help')} value={l.price} onChange={(v) => change(i, { price: v })} />
      </Card>
    })}
    <Card>
      <div><Button onClick={() => set('lines')([...f.lines, blank()])}>+ {t('po.add_line')}</Button></div>
      <p role="status"><strong>{t('po.total')}: TZS {formatInt(preview.total)}</strong>{preview.unpriced > 0 && <><br /><span className="hint">{t('po.unpriced', { n: preview.unpriced })}</span></>}</p>
      <TextField optional label={t('po.terms')} hint={t('po.terms_help')} value={f.terms} onChange={set('terms')} />
      <TextField multiline optional label={t('po.message')} hint={t('po.message_help')} value={f.notes} onChange={set('notes')} />
      <Check label={t('po.is_ordered')} value={f.ordered} onChange={set('ordered')} /><p className="hint">{t('po.is_ordered_help')}</p>
      <FormFoot onCancel={() => go(editing ? `/order/${editing.id}` : '/purchases')} busy={busy} error={error} />
    </Card>
  </form></Page>
}

export function OrderPage({ id }: { id: string }) {
  const { t, lang, data, actor, notify } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'receive' | 'end' | 'move' | 'deposit' | 'refund' | { undo: string } | { arrive: string } | { cost: string } | { fix: string } | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const o = data.orders.find((x) => x.id === id)
  const s = data.suppliers.find((x) => x.id === o?.supplier_id)
  if (!o || !s) return <Page title={t('po.title')} back="/purchases"><Empty>{t('err.not_found')}</Empty></Page>
  const state = orderState(o, data)
  const progress = orderProgress(o, data)
  const total = orderTotal(o.lines)
  const undone = new Set(data.stock.map((m) => m.reverses_id))
  const moves = data.stock.filter((m) => m.order_id === id && !m.reverses_id).sort((a, b) => b.event_date.localeCompare(a.event_date) || b.created_at.localeCompare(a.created_at))
  const gone = new Set(data.expenses.map((e) => e.reverses_id))
  const costOf = (batch: string) => data.expenses.find((e) => e.order_id === id && e.batch_id === batch && e.category === 'chicks' && !e.reverses_id && !gone.has(e.id))
  const unused = depositUse(data.expenses, data.payments).unused.get(id) ?? 0
  const taken = new Set(data.payments.map((p) => p.reverses_id))
  const advances = data.payments.filter((p) => p.order_id === id && !p.reverses_id).sort((a, b) => b.payment_date.localeCompare(a.payment_date) || b.created_at.localeCompare(a.created_at))
  const share = async () => {
    const text = orderText(o, s, data, t, lang)
    try { if (navigator.share) { await navigator.share({ text }); return } } catch (e) { if (e instanceof DOMException && e.name === 'AbortError') return }
    await navigator.clipboard.writeText(text)
    notify(t('act.copied'))
  }
  const live = o.status === 'draft' || (o.status === 'ordered' && state !== 'received')
  return <Page title={o.order_no} back="/purchases" actions={<>
    {o.status === 'ordered' && state !== 'received' && o.kind === 'stock' && <Button kind="primary" onClick={() => setOpen('receive')}>{t('po.receive')}</Button>}
    {o.status === 'draft' && <><LinkButton kind="primary" to={`/order/edit/${id}`}>{t('act.edit')}</LinkButton><Button disabled={busy} onClick={() => void run(() => { const { supplier_id, kind, order_date, expected_date, terms, notes, lines } = o; return c.saveOrder(actor, id, { supplier_id, kind, order_date, expected_date, terms, notes, lines }, true) })}>{t('po.mark')}</Button></>}
    {o.status === 'ordered' && state !== 'received' && <Button onClick={() => setOpen('deposit')}>{t('po.pay_deposit')}</Button>}
    {state !== 'cancelled' && <Button onClick={() => void run(share)}>{t('po.share')}</Button>}
    <LinkButton to={`/order/new/${id}`}>{t('po.copy')}</LinkButton>
    {live && <Button onClick={() => setOpen('end')}>{t(state === 'part' ? 'po.close' : 'po.cancel')}</Button>}
  </>}>
    {error && !open && <Note tone="warn">{error}</Note>}
    <Card><p><State order={o} /></p><dl className="facts">{([[t('f.supplier'), <a href={`#/supplier/${s.id}`}>{s.name}</a>], [t('po.date'), date(o.order_date)], [t('po.expected'), <>{o.expected_date ? date(o.expected_date) : '–'}{o.status === 'ordered' && live && <> <Button kind="quiet" label={`${t('act.edit')}: ${t('po.expected')}`} onClick={() => setOpen('move')}>{t('act.edit')}</Button></>}</>], [t('po.terms'), o.terms], [t('po.message'), o.notes], [t('f.reason'), o.close_reason]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Card>
    <Card title={t('po.goods')}><ul className="list">{progress.map((p) => {
      const l = p.line
      const n = (base: number) => formatQty((base * 1000) / l.unit_milli)
      const price = orderLineTotal(l)
      const planned = l.batch_id && p.outstanding > 0
      return <li key={l.id}><div className="item"><span><strong>{lineName(l, data)}</strong><br /><span className="hint">{formatQty(l.quantity_milli)} {l.unit}{l.unit_price_tzs !== null && ` × ${formatInt(l.unit_price_tzs)}`} · {t('po.got', { n: n(p.received) })}{l.batch_id && !planned && p.received < p.ordered && ` · ${t('po.short', { n: n(p.ordered - p.received) })}`}</span></span><span className="end">{price === null ? t('po.no_price') : formatInt(price)}
        {o.status === 'ordered' && planned && <><br /><Button kind="quiet" onClick={() => setOpen({ arrive: l.batch_id! })}>{t('flock.arrival')}</Button></>}
        {l.batch_id && p.received > 0 && !costOf(l.batch_id) && <><br /><Button kind="quiet" onClick={() => setOpen({ cost: l.batch_id! })}>{t('po.record_cost')}</Button></>}</span></div></li>
    })}</ul><p><strong>{t('po.total')}: TZS {formatInt(total.total)}</strong></p>{total.unpriced > 0 && <p className="hint">{t('po.unpriced', { n: total.unpriced })}</p>}<p className="hint">{t('po.total_note')}</p></Card>
    {advances.length > 0 && <Card title={t('po.advance')} actions={unused > 0 && <Button kind="quiet" onClick={() => setOpen('refund')}>{t('po.record_refund')}</Button>}><ul className="list">{advances.map((p) => {
      const off = taken.has(p.id)
      return <li key={p.id}><div className="item"><span className={off ? 'struck' : ''}><strong>{t(p.direction === 'out' ? 'po.deposit' : 'po.refund')}: {formatInt(p.amount_tzs)}</strong><br /><span className="hint">{[date(p.payment_date), t(`method.${p.method}`), p.reference].filter(Boolean).join(' · ')}</span></span><span className="end">{off ? <Badge>{t('mv.corrected')}</Badge> : <Button kind="quiet" label={`${t('act.correct')}: ${formatInt(p.amount_tzs)}`} onClick={() => setOpen({ undo: p.id })}>{t('act.correct')}</Button>}</span></div></li>
    })}</ul><p>{t('po.advance_left', { amount: formatInt(unused) })}</p></Card>}
    {moves.length > 0 && <Card title={t('po.deliveries')}><ul className="list">{moves.map((m) => {
      const off = undone.has(m.id)
      const cost = data.expenses.find((e) => e.id === m.expense_id)?.amount_tzs
      return <li key={m.id}><div className="item"><span className={off ? 'struck' : ''}><strong>{data.items.find((i) => i.id === m.item_id)?.name}: {m.entered_quantity} {m.entered_unit}</strong><br /><span className="hint">{[date(m.event_date), cost === undefined ? t('po.no_cost') : `TZS ${formatInt(cost)}`, m.lot].filter(Boolean).join(' · ')}</span></span><span className="end">{off ? <Badge>{t('mv.corrected')}</Badge> : <Button kind="quiet" label={`${t('act.correct')}: ${m.entered_quantity} ${m.entered_unit}`} onClick={() => setOpen({ fix: m.id })}>{t('act.correct')}</Button>}</span></div></li>
    })}</ul></Card>}
    <Attachments table="purchase_orders" id={id} />
    {open === 'deposit' && <PayForm title={t('po.pay_deposit')} balance={0} note={t('po.deposit_note', { total: formatInt(total.total) })} onClose={close} onSave={(v) => c.payDeposit(actor, { orderId: id, ...v })} />}
    {open === 'refund' && <PayForm title={t('po.record_refund')} balance={unused} note={t('po.refund_note')} onClose={close} onSave={(v) => c.recordRefund(actor, { orderId: id, ...v })} />}
    {open && typeof open === 'object' && 'undo' in open && <CorrectSheet title={t('act.correct')} note={t('po.fix_deposit')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.reversePayment(actor, open.undo, r)).then((ok) => { if (ok) close() })} />}
    {open === 'receive' && <ReceiveForm order={o} onClose={close} />}
    {open === 'move' && <DateForm order={o} onClose={close} />}
    {open === 'end' && <CorrectSheet title={t(state === 'part' ? 'po.close' : 'po.cancel')} label={t(state === 'part' ? 'po.close' : 'po.cancel')} note={t(state === 'part' ? 'po.close_note' : 'po.cancel_note')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.endOrder(actor, id, r)).then((ok) => { if (ok) close() })} />}
    {open && typeof open === 'object' && 'fix' in open && <CorrectSheet title={t('act.correct')} note={t('po.fix_note')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.reverseStock(actor, open.fix, r)).then((ok) => { if (ok) close() })} />}
    {open && typeof open === 'object' && 'arrive' in open && <Arrival batch={data.batches.find((b) => b.id === open.arrive)!} onClose={close} />}
    {open && typeof open === 'object' && 'cost' in open && can('finance') && <CostForm order={o} batchId={open.cost} birds={progress.find((p) => p.line.batch_id === open.cost)!.received / 1000} onClose={close} />}
  </Page>
}

function DateForm({ order, onClose }: { order: PurchaseOrder; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ date: order.expected_date ?? '' })
  return <Sheet title={t('po.expected')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.moveDelivery(actor, order.id, f.date || null)).then((ok) => ok && onClose()) }}><TextField type="date" optional label={t('po.expected')} value={f.date} onChange={set('date')} /><FormFoot onCancel={onClose} busy={busy} error={error} /></form></Sheet>
}
function CostForm({ order, batchId, birds, onClose }: { order: PurchaseOrder; batchId: string; birds: number; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const price = order.lines.find((l) => l.batch_id === batchId)?.unit_price_tzs
  const { f, set } = useForm({ amount: price ? String(price * birds) : '', due: '' })
  return <Sheet title={t('po.record_cost')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.recordChickCost(actor, { orderId: order.id, batchId, amount: read.int(f.amount, t('flock.chick_cost')), dueDate: f.due || null })).then((ok) => ok && onClose()) }}><Note>{t('po.cost_note')}</Note><NumField label={t('flock.chick_cost')} value={f.amount} onChange={set('amount')} /><TextField type="date" optional label={t('po.due')} value={f.due} onChange={set('due')} /><FormFoot onCancel={onClose} busy={busy} error={error} /></form></Sheet>
}

function ReceiveForm({ order, onClose }: { order: PurchaseOrder; onClose: () => void }) {
  const { t, data, actor, today, notify } = useApp()
  const methods = useMethods()
  const { busy, error, run } = useAction(t)
  const [id] = useState(newId)
  const left = orderProgress(order, data).filter((p) => p.outstanding > 0)
  const price = (l: OrderLine, qty: string) => { const n = parseNumber(qty); return n === null || l.unit_price_tzs === null ? '' : String(orderLineTotal({ quantity_milli: toMilli(n), unit_price_tzs: l.unit_price_tzs })) }
  const { f, set } = useForm(() => ({ date: today, charge: '', paid: false, due: '', method: 'cash' as Payment['method'], notes: '',
    lines: left.map((p) => { const qty = plain(Math.round((p.outstanding * 1000) / p.line.unit_milli)); return { line: p.line, qty, cost: price(p.line, qty), typed: false, lot: '', expiry: '' } }) }))
  const deposit = depositUse(data.expenses, data.payments).unused.get(order.id) ?? 0
  type Row = (typeof f.lines)[number]
  const change = (i: number, patch: Partial<Row>) => set('lines')(f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const sum = f.lines.reduce((s, l) => s + (parseNumber(l.cost || '0') ?? 0), 0) + (parseNumber(f.charge || '0') ?? 0)
  return <Sheet title={`${t('po.receive')}: ${order.order_no}`} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    await c.receiveOrder(actor, { id, orderId: order.id, date: read.date(f.date, t('f.date')), deliveryCharge: read.int(f.charge, t('po.charge'), 0), paid: f.paid, method: f.method, dueDate: f.paid ? null : f.due || null, notes: f.notes,
      lines: f.lines.map((l) => ({ lineId: l.line.id, quantityMilli: read.milli(l.qty, t('po.arrived'), 0), entered: l.qty.trim(), cost: read.optionalInt(l.cost, t('stock.cost')), lot: l.lot, expiryDate: l.expiry || null })) })
    notify(t('act.saved'))
  }).then((ok) => ok && onClose()) }}>
    <Note>{t('po.receive_note')}</Note>
    <TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} />
    {f.lines.map((l, i) => <fieldset className="lines" key={l.line.id}><legend>{lineName(l.line, data)}</legend>
      <NumField decimal label={`${t('po.arrived')} (${l.line.unit})`} hint={t('po.left', { n: formatQty((left[i]!.outstanding * 1000) / l.line.unit_milli) })} value={l.qty} onChange={(v) => change(i, { qty: v, ...(l.typed ? {} : { cost: price(l.line, v) }) })} />
      <NumField optional label={t('stock.cost')} hint={l.cost ? undefined : t('po.cost_blank')} value={l.cost} onChange={(v) => change(i, { cost: v, typed: true })} />
      <div className="two"><TextField optional label={t('stock.lot')} value={l.lot} onChange={(v) => change(i, { lot: v })} /><TextField type="date" optional label={t('stock.expiry')} value={l.expiry} onChange={(v) => change(i, { expiry: v })} /></div></fieldset>)}
    <NumField optional label={t('po.charge')} hint={t('po.charge_help')} value={f.charge} onChange={set('charge')} />
    <p role="status"><strong>{t('po.invoice')}: TZS {formatInt(sum)}</strong>{deposit > 0 && <><br />{t('po.after_advance', { amount: formatInt(deposit), left: formatInt(Math.max(0, sum - deposit)) })}</>}</p>
    <Check label={t('flock.paid_now')} value={f.paid} onChange={set('paid')} />{f.paid ? <Select label={t('f.method')} value={f.method} onChange={set('method')} options={methods} /> : <TextField type="date" optional label={t('po.due')} value={f.due} onChange={set('due')} />}
    <TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
