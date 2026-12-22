import { useState } from 'react'
import { read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Check, Choice, CorrectSheet, DataTable, Empty, FormFoot, LinkButton, Note, NumField, opt, Page, Select, Sheet, Stat, TextField, useDate, useMethods } from '../kit'
import { pickedSupplier, SupplierField } from './Purchases'
import * as c from '../../data/commands'
import { averageUnitCost, daysOfStock, lotsOnHand, stockOnHand, stockSign, valueAt } from '../../domain/inventory'
import { onOrder } from '../../domain/purchasing'
import { formatInt, formatQty, toMilli } from '../../domain/units'
import { ITEM_CATEGORIES, UNITS, type InventoryItem, type StockMovement } from '../../domain/schemas'

export function Stock() {
  const { t, data } = useApp()
  const can = useCan()
  const [adding, setAdding] = useState(false)
  return <Page title={t('nav.stock')} actions={can('stock.manage') && <Button kind="primary" onClick={() => setAdding(true)}>{t('stock.new_item')}</Button>}>
    {ITEM_CATEGORIES.map((cat) => {
      const items = data.items.filter((i) => i.category === cat && i.active)
      return items.length > 0 && <Card key={cat} title={t(`cat.${cat}`)}><ul className="list">{items.map((i) => {
        const m = data.stock.filter((x) => x.item_id === i.id)
        const hand = stockOnHand(m)
        return <li key={i.id}><a className="item" href={`#/stock/${i.id}`}><strong>{i.name}</strong><span className="end">{formatQty(hand)} {t(`unit.${i.base_unit}`)}<br />{hand < 0 ? <Badge tone="bad">{t('sev.attention')}</Badge> : i.reorder_level_milli > 0 && hand <= i.reorder_level_milli ? <Badge tone="warn">{t('sev.attention')}</Badge> : <span className="hint">{i.pack_size_milli ? `${formatQty(hand / (i.pack_size_milli / 1000), 1)} ${i.pack_name}` : ''}</span>}</span></a></li>
      })}</ul></Card>
    })}
    {adding && <ItemForm onClose={() => setAdding(false)} />}
  </Page>
}

function ItemForm({ item, onClose }: { item?: InventoryItem; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ name: item?.name ?? '', category: item?.category ?? 'feed', unit: item?.base_unit ?? 'kg', pack: item?.pack_name ?? '', size: item?.pack_size_milli ? formatQty(item.pack_size_milli) : '', reorder: item ? formatQty(item.reorder_level_milli) : '', active: item?.active ?? true })
  const produce = item?.category === 'produce'
  return <Sheet title={item?.name ?? t('stock.new_item')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    const size = f.size.trim() ? read.milli(f.size, t('stock.pack_size')) : 0
    await c.saveItem(actor, item?.id ?? null, { name: read.text(f.name, t('f.name')), category: f.category, base_unit: f.category === 'feed' ? 'kg' : f.unit, pack_name: f.pack, pack_size_milli: size > 0 ? size : null, reorder_level_milli: read.milli(f.reorder, t('stock.reorder'), 0), active: f.active })
  }).then((ok) => ok && onClose()) }}>
    <TextField label={t('f.name')} value={f.name} onChange={set('name')} />
    {!produce && <div className="two"><Select label={t('f.category')} value={f.category} onChange={set('category')} options={opt(ITEM_CATEGORIES.filter((x) => x !== 'produce'), (x) => t(`cat.${x}`))} />{f.category !== 'feed' && <Select label={t('stock.base')} value={f.unit} onChange={set('unit')} options={opt(UNITS.filter((u) => u !== 'egg'), (u) => t(`unit.${u}`))} />}</div>}
    <div className="two"><TextField optional label={t('stock.pack')} value={f.pack} onChange={set('pack')} /><NumField decimal optional label={`${t('stock.pack_size')} (${t(`unit.${f.category === 'feed' ? 'kg' : f.unit}`)})`} value={f.size} onChange={set('size')} /></div>
    <NumField decimal optional label={`${t('stock.reorder')} (${t(`unit.${f.category === 'feed' ? 'kg' : f.unit}`)})`} value={f.reorder} onChange={set('reorder')} />
    {item && !produce && <Check label={t('house.active')} value={f.active} onChange={set('active')} />}
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

export function StockItem({ id }: { id: string }) {
  const { t, data, actor, today } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'move' | 'count' | 'edit' | StockMovement | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const item = data.items.find((i) => i.id === id)
  if (!item) return <Page title={t('nav.stock')} back="/stock"><Empty>{t('err.not_found')}</Empty></Page>
  const moves = data.stock.filter((m) => m.item_id === id)
  const hand = stockOnHand(moves)
  const days = daysOfStock(moves, today)
  const unit = t(`unit.${item.base_unit}`)
  const reversed = new Set(moves.map((m) => m.reverses_id))
  const value = valueAt(Math.max(0, hand), averageUnitCost(moves, new Map(data.expenses.map((e) => [e.id, e]))))
  const bought = new Map(data.expenses.map((e) => [e.id, e]))
  const rows = moves.filter((m) => !m.reverses_id).sort((a, b) => b.event_date.localeCompare(a.event_date) || b.created_at.localeCompare(a.created_at)).slice(0, 80)
  const manual = item.category !== 'produce'
  const coming = onOrder(id, data.orders, data)
  return <Page title={item.name} back="/stock" actions={can('stock.manage') && <>{manual && <Button kind="primary" onClick={() => setOpen('move')}>{t('stock.record')}</Button>}{manual && data.suppliers.some((s) => s.active) && <LinkButton to={`/order/new/${id}`}>{t('po.new')}</LinkButton>}<Button onClick={() => setOpen('count')}>{t('stock.count')}</Button><Button onClick={() => setOpen('edit')}>{t('act.edit')}</Button></>}>
    <dl className="stats"><Stat label={t('stock.on_hand')} value={`${formatQty(hand)} ${unit}`} sub={item.pack_size_milli ? `${formatQty(hand / (item.pack_size_milli / 1000), 1)} ${item.pack_name}` : undefined} />{days !== null && <Stat label={t('rc.days_left')} value={days} help={t('stock.days_help')} />}{coming > 0 && <Stat label={t('po.on_order')} value={`${formatQty(coming)} ${unit}`} />}{value !== null && manual && <Stat label={t('rc.value')} value={formatInt(value)} />}</dl>
    {lotsOnHand(moves).length > 0 && <Card title={t('stock.lots')}><ul className="list">{lotsOnHand(moves).map((l) => <li key={`${l.lot}${l.expiry}`}><div className="item"><span><strong>{l.lot || t('stock.no_lot')}</strong><br /><span className="hint">{t('stock.expires', { date: date(l.expiry) })}</span></span><span className="end">{formatQty(l.milli)} {unit}{l.expiry < today && <><br /><Badge tone="bad">{t('stock.expired')}</Badge></>}</span></div></li>)}</ul><p className="hint">{t('stock.lots_help')}</p></Card>}
    <Card title={t('stock.ledger')}>{rows.length === 0 ? <Empty>{t('stock.empty')}</Empty> : <DataTable label={t('stock.ledger')} head={[{ title: t('f.date') }, { title: t('f.record') }, { title: `${t('f.quantity')} (${unit})`, num: true }, { title: t('f.action') }]} rows={rows.map((m) => {
      const gone = reversed.has(m.id)
      const note = [data.batches.find((b) => b.id === m.batch_id)?.code, m.lot, bought.get(m.expense_id ?? '')?.supplier, bought.has(m.expense_id ?? '') && `TZS ${formatInt(bought.get(m.expense_id!)!.amount_tzs)}`, m.expiry_date && t('stock.expires', { date: date(m.expiry_date) }), m.notes].filter(Boolean).join(' · ')
      return [date(m.event_date), <><span className={gone ? 'struck' : ''}>{t(`sk.${m.kind}`)}</span>{note && <><br /><span className="hint">{note}</span></>}</>, <span className={gone ? 'struck' : ''}>{stockSign(m) > 0 ? '+' : '−'}{formatQty(m.quantity_milli)}</span>, gone ? <Badge>{t('mv.corrected')}</Badge> : can('stock.manage') && !m.sale_id && !m.egg_log_id && !m.treatment_id ? <Button kind="quiet" onClick={() => setOpen(m)}>{t('act.correct')}</Button> : '']
    })} />}</Card>
    {open === 'move' && <MoveForm item={item} hasMoves={moves.length > 0} onClose={close} />}
    {open === 'count' && <CountForm item={item} hand={hand} onClose={close} />}
    {open === 'edit' && <ItemForm item={item} onClose={close} />}
    {open && typeof open === 'object' && <CorrectSheet title={t('act.correct')} note={t('mv.correct_note')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.reverseStock(actor, open.id, r)).then((ok) => { if (ok) close() })} />}
  </Page>
}

function MoveForm({ item, hasMoves, onClose }: { item: InventoryItem; hasMoves: boolean; onClose: () => void }) {
  const { t, actor, today, data } = useApp()
  const methods = useMethods()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ kind: (hasMoves ? 'purchase' : 'opening') as c.StockInput['kind'], qty: '', unit: item.pack_size_milli ? 'pack' : 'base', date: today, batch: '', cost: '', supplier: '', supplierId: '', due: '', paid: true, method: 'cash' as c.StockInput['method'], lot: '', expiry: '', notes: '' })
  const incoming = f.kind === 'purchase' || f.kind === 'opening'
  const unit = t(`unit.${item.base_unit}`)
  return <Sheet title={item.name} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    const n = read.number(f.qty, t('f.quantity'))
    const pack = f.unit === 'pack' && item.pack_size_milli
    await c.recordStock(actor, { itemId: item.id, kind: f.kind, quantityMilli: pack ? Math.round(n * item.pack_size_milli!) : toMilli(n), entered: f.qty.trim(), unit: pack ? item.pack_name : item.base_unit, date: read.date(f.date, t('f.date')), batchId: incoming ? null : f.batch || null, cost: incoming && f.cost.trim() ? read.int(f.cost, t('stock.cost')) : null, ...pickedSupplier(f.supplierId, f.supplier, data.suppliers), dueDate: f.due || null, paid: f.paid, method: f.method, lot: f.lot, expiryDate: incoming && f.expiry ? f.expiry : null, notes: f.notes })
  }).then((ok) => ok && onClose()) }}>
    <Choice label={t('stock.kind')} value={f.kind} onChange={set('kind')} options={opt(['opening', 'purchase', 'issue', 'return', 'wastage', 'expiry'] as const, (k) => t(`sk.${k}`))} />
    <div className="two"><NumField decimal label={t('f.quantity')} value={f.qty} onChange={set('qty')} /><Choice label={t('f.unit')} value={f.unit} onChange={set('unit')} options={[...(item.pack_size_milli ? [['pack', `${item.pack_name} (${formatQty(item.pack_size_milli)} ${unit})`] as const] : []), ['base', unit] as const]} /></div>
    <TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} />
    {incoming ? <><NumField optional label={t('stock.cost')} hint={t('stock.cost_help')} value={f.cost} onChange={set('cost')} />
      {f.kind === 'purchase' && <><SupplierField id={f.supplierId} name={f.supplier} onId={set('supplierId')} onName={set('supplier')} />{f.cost && <><Check label={t('flock.paid_now')} value={f.paid} onChange={set('paid')} />{f.paid ? <Select label={t('f.method')} value={f.method} onChange={set('method')} options={methods} /> : <TextField type="date" optional label={t('po.due')} value={f.due} onChange={set('due')} />}</>}</>}
      <div className="two"><TextField optional label={t('stock.lot')} value={f.lot} onChange={set('lot')} /><TextField type="date" optional label={t('stock.expiry')} value={f.expiry} onChange={set('expiry')} /></div></>
      : <Select optional label={t('f.batch')} value={f.batch} onChange={set('batch')} options={[['', t('f.none')], ...data.batches.filter((b) => b.status === 'active').map((b) => [b.id, b.code] as const)]} />}
    <TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function CountForm({ item, hand, onClose }: { item: InventoryItem; hand: number; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ counted: '', reason: '' })
  const unit = t(`unit.${item.base_unit}`)
  return <Sheet title={t('stock.count')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.adjustStock(actor, { itemId: item.id, countedMilli: read.milli(f.counted, t('stock.counted', { unit })), reason: f.reason })).then((ok) => ok && onClose()) }}><Note>{t('flock.count_note', { n: `${formatQty(hand)} ${unit}` })}</Note><NumField decimal label={t('stock.counted', { unit })} value={f.counted} onChange={set('counted')} /><TextField label={t('f.reason')} value={f.reason} onChange={set('reason')} /><FormFoot onCancel={onClose} busy={busy} error={error} /></form></Sheet>
}
