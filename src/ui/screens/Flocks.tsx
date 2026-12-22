import { useState } from 'react'
import { go, read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Check, CorrectSheet, DataTable, Empty, FormFoot, LinkButton, Note, NumField, opt, Page, Select, Sheet, Stat, TextField, useDate, useMethods } from '../kit'
import { WithdrawalNotes } from './Health'
import { CountLine } from '../charts'
import { Attachments } from './Documents'
import * as c from '../../data/commands'
import { addDays, daysBetween } from '../../domain/dates'
import { ageInDays, birdSign, henDayPercent, liveBirds, mortality } from '../../domain/flock'
import { netStock } from '../../domain/inventory'
import { profitAndLoss } from '../../domain/finance'
import { financeData } from '../../reports/build'
import { depositUse } from '../../domain/finance'
import { formatInt, formatPercent, formatQty, fromMilli } from '../../domain/units'
import { GROUPS, type Batch, type BirdMovement, type EggLog, type House } from '../../domain/schemas'

const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))

export function Flocks() {
  const { t, data } = useApp()
  const can = useCan()
  const [open, setOpen] = useState<'batch' | House | 'house' | null>(null)
  const order = { active: 0, planned: 1, closed: 2, archived: 3 }
  const batches = [...data.batches].sort((a, b) => order[a.status] - order[b.status] || a.code.localeCompare(b.code))
  return <Page title={t('nav.flocks')} actions={can('flock.manage') && <Button kind="primary" onClick={() => setOpen('batch')}>{t('flock.new')}</Button>}>
    <Card>{batches.length === 0 ? <Empty>{t('flock.none')}</Empty> : <ul className="list">{batches.map((b) => <li key={b.id}><a className={`item g-${b.production_group}`} href={`#/flock/${b.id}`}><span><strong><i className="dot" />{b.code}</strong><br /><span className="hint">{t(`grp.${b.production_group}`)} · {data.houses.find((h) => h.id === b.house_id)?.name}</span></span><span className="end">{b.status === 'planned' ? formatInt(b.birds_ordered + b.extra_birds) : formatInt(liveBirds(data.birds.filter((m) => m.batch_id === b.id)))}<br /><Badge tone={b.status === 'active' ? 'good' : 'plain'}>{t(`flock.status.${b.status}`)}</Badge></span></a></li>)}</ul>}</Card>
    <Card title={t('flock.houses')} actions={can('flock.manage') && <Button kind="quiet" onClick={() => setOpen('house')}>+ {t('flock.new_house')}</Button>}>
      <ul className="list">{data.houses.map((h) => <li key={h.id}><button className={`item g-${h.production_group}`} disabled={!can('flock.manage')} onClick={() => setOpen(h)}><span><strong><i className="dot" />{h.name}</strong><br /><span className="hint">{[h.floor_area_m2 && `${formatInt(h.floor_area_m2)} m²`, h.capacity && `${t('house.capacity')}: ${formatInt(h.capacity)}`, !h.active && t('f.no')].filter(Boolean).join(' · ')}</span></span>{can('flock.manage') && <span className="end">{t('act.edit')} ›</span>}</button></li>)}</ul>
    </Card>
    {open === 'batch' && <BatchForm onClose={() => setOpen(null)} />}
    {open && open !== 'batch' && <HouseForm house={open === 'house' ? null : open} onClose={() => setOpen(null)} />}
  </Page>
}

function HouseForm({ house, onClose }: { house: House | null; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ name: house?.name ?? '', group: house?.production_group ?? 'chotara', area: str(house?.floor_area_m2), capacity: str(house?.capacity), multi: house?.allow_multiple_batches ?? false, notes: house?.notes ?? '', active: house?.active ?? true })
  return <Sheet title={house?.name ?? t('flock.new_house')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.saveHouse(actor, house?.id ?? null, { name: read.text(f.name, t('f.name')), production_group: f.group, floor_area_m2: read.optionalInt(f.area, t('house.area')), capacity: read.optionalInt(f.capacity, t('house.capacity')), allow_multiple_batches: f.multi, notes: f.notes, active: f.active })).then((ok) => ok && onClose()) }}>
    <TextField label={t('f.name')} value={f.name} onChange={set('name')} />
    <Select label={t('flock.group')} value={f.group} onChange={set('group')} options={opt(GROUPS, (g) => t(`grp.${g}`))} />
    <div className="two"><NumField optional label={t('house.area')} value={f.area} onChange={set('area')} /><NumField optional label={t('house.capacity')} value={f.capacity} onChange={set('capacity')} /></div>
    <Check label={t('house.multi')} value={f.multi} onChange={set('multi')} />{house && <Check label={t('house.active')} value={f.active} onChange={set('active')} />}
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

function BatchForm({ batch, onClose }: { batch?: Batch; onClose: () => void }) {
  const { t, actor, data, today } = useApp()
  const { busy, error, run } = useAction(t)
  const houses = data.houses.filter((h) => h.active || h.id === batch?.house_id)
  const { f, set } = useForm({ code: batch?.code ?? '', house: batch?.house_id ?? houses[0]?.id ?? '', breed: batch?.breed ?? '', supplier: batch?.supplier ?? '', ref: batch?.source_ref ?? '', arrival: batch?.arrival_date ?? today, ordered: str(batch?.birds_ordered), extra: str(batch?.extra_birds), output: batch?.planned_output_date ?? '', notes: batch?.notes ?? '', hatch: batch?.hatch_date ?? '' })
  const planned = !batch || batch.status === 'planned'
  return <Sheet title={batch ? batch.code : t('flock.new')} onClose={onClose}><form onSubmit={(e) => {
    e.preventDefault()
    void run(async () => {
      const house = houses.find((h) => h.id === f.house)
      const id = await c.saveBatch(actor, batch?.id ?? null, {
        code: read.text(f.code, t('flock.code')), house_id: read.text(f.house, t('f.house')), production_group: batch?.production_group ?? house!.production_group, breed: f.breed, supplier: f.supplier, source_ref: f.ref,
        growth_profile_id: batch?.growth_profile_id ?? null, hatch_date: planned ? batch?.hatch_date ?? null : f.hatch || null, arrival_date: planned ? f.arrival || null : batch.arrival_date, birds_ordered: read.int(f.ordered, t('flock.ordered')), extra_birds: read.int(f.extra, t('flock.extra'), 0),
        males: batch?.males ?? null, females: batch?.females ?? null, planned_output_date: f.output || null, notes: f.notes,
      })
      onClose()
      if (!batch) go(`/flock/${id}`)
    })
  }}>
    <div className="two"><TextField label={t('flock.code')} value={f.code} onChange={set('code')} /><Select label={t('f.house')} value={f.house} onChange={set('house')} options={houses.map((h) => [h.id, `${h.name} (${t(`grp.${h.production_group}`)})`] as const)} /></div>
    <div className="two"><NumField label={t('flock.ordered')} value={f.ordered} onChange={set('ordered')} /><NumField optional label={t('flock.extra')} value={f.extra} onChange={set('extra')} /></div>
    {planned && <TextField type="date" optional label={t('flock.planned_arrival')} value={f.arrival} onChange={set('arrival')} />}
    {!planned && <TextField type="date" optional max={batch.arrival_date ?? undefined} label={t('flock.hatched')} value={f.hatch} onChange={set('hatch')} />}
    <div className="two"><TextField optional label={t('flock.breed')} value={f.breed} onChange={set('breed')} /><TextField optional label={t('f.supplier')} value={f.supplier} onChange={set('supplier')} /></div>
    <TextField type="date" optional label={t('flock.output_date')} value={f.output} onChange={set('output')} />
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

type Open = 'edit' | 'arrival' | 'transfer' | 'count' | 'close' | { bird: BirdMovement } | { egg: EggLog } | null
export function Flock({ id }: { id: string }) {
  const { t, data, today, actor } = useApp()
  const can = useCan()
  const date = useDate()
  const [open, setOpen] = useState<Open>(null)
  const { busy, error, run, setError } = useAction(t)
  const close = () => { setOpen(null); setError(null) }
  const b = data.batches.find((x) => x.id === id)
  if (!b) return <Page title={t('nav.flocks')} back="/flocks"><Empty>{t('err.not_found')}</Empty></Page>
  const birds = data.birds.filter((m) => m.batch_id === id)
  const eggs = data.eggs.filter((e) => e.batch_id === id)
  const live = liveBirds(birds)
  const m = mortality(birds)
  const age = ageInDays(b, today)
  const feedIds = new Set(data.items.filter((i) => i.category === 'feed').map((i) => i.id))
  const feedMoves = data.stock.filter((x) => x.batch_id === id && feedIds.has(x.item_id))
  const yesterday = addDays(today, -1)
  const fedYesterday = fromMilli(netStock(feedMoves, ['issue'], yesterday, yesterday))
  const birdsYesterday = liveBirds(birds, yesterday)
  const layRate = henDayPercent(eggs, birds, addDays(today, -6), today, 'total')
  const reversed = new Set([...birds.map((x) => x.reverses_id), ...eggs.map((x) => x.reverses_id)])
  const start = b.arrival_date && b.arrival_date > addDays(today, -29) ? b.arrival_date : addDays(today, -29)
  const points = b.status === 'active' ? Array.from({ length: Math.max(1, daysBetween(start, today) + 1) }, (_, i) => { const d = addDays(start, i); return { date: d, value: liveBirds(birds, d) } }) : []
  const history = [
    ...birds.filter((x) => !x.reverses_id).map((x) => ({ key: x.id, date: x.event_date, at: x.created_at, label: t(`mv.${x.kind}`), value: `${birdSign(x) > 0 ? '+' : '−'}${formatInt(x.quantity)}`, note: [x.suspected_cause, x.notes].filter(Boolean).join(' · '), gone: reversed.has(x.id), fix: x.sale_id || x.kind === 'placement' ? null : { bird: x } })),
    ...eggs.filter((x) => !x.reverses_id).map((x) => ({ key: x.id, date: x.log_date, at: x.created_at, label: t('mv.eggs'), value: formatInt(x.total), note: '', gone: reversed.has(x.id), fix: { egg: x } })),
    ...feedMoves.filter((x) => x.kind === 'issue' && !x.reverses_id).map((x) => ({ key: x.id, date: x.event_date, at: x.created_at, label: data.items.find((i) => i.id === x.item_id)?.name ?? '', value: `${formatQty(x.quantity_milli)} kg`, note: '', gone: data.stock.some((y) => y.reverses_id === x.id), fix: null })),
    ...data.logs.filter((l) => l.batch_id === id && (l.observations || l.health_note)).map((l) => ({ key: l.id, date: l.log_date, at: l.created_at, label: t('f.notes'), value: '', note: [l.health_note, l.observations].filter(Boolean).join(' · '), gone: false, fix: null })),
  ].sort((x, y) => y.date.localeCompare(x.date) || y.at.localeCompare(x.at))
  const pnl = can('finance') && b.arrival_date ? profitAndLoss(financeData(data), b.arrival_date, today, id) : null

  return <Page title={b.code} back="/flocks" actions={<>
    {b.status === 'planned' && can('flock.manage') && <Button kind="primary" onClick={() => setOpen('arrival')}>{t('flock.arrival')}</Button>}
    {b.status === 'planned' && can('finance') && data.suppliers.some((s) => s.active) && !data.orders.some((o) => o.status === 'ordered' && o.lines.some((l) => l.batch_id === id)) && <LinkButton to={`/order/new/${id}`}>{t('po.order_chicks')}</LinkButton>}
    {b.status === 'active' && can('log.write') && <LinkButton kind="primary" to={`/log/${id}`}>{t('home.log_now')}</LinkButton>}
    {b.status === 'active' && <LinkButton to={`/health/${id}`}>{t('hl.link')}</LinkButton>}
    {b.status !== 'planned' && <LinkButton to={`/growth/${id}`}>{t('gr.title')}</LinkButton>}
    {b.status === 'active' && can('sales') && <LinkButton to={`/sale/new/${id}`}>{t('sale.new')}</LinkButton>}
    {can('flock.manage') && <Button onClick={() => setOpen('edit')}>{t('act.edit')}</Button>}
  </>}>
    <p className={`g-${b.production_group}`}><i className="dot" />{t(`grp.${b.production_group}`)} · {data.houses.find((h) => h.id === b.house_id)?.name} · <Badge tone={b.status === 'active' ? 'good' : 'plain'}>{t(`flock.status.${b.status}`)}</Badge></p>
    <WithdrawalNotes batchId={id} />
    {b.status === 'planned' ? <Card><dl className="money-lines"><div><dt>{t('flock.ordered')}</dt><dd>{formatInt(b.birds_ordered)}</dd></div><div><dt>{t('flock.extra')}</dt><dd>{formatInt(b.extra_birds)}</dd></div><div><dt>{t('flock.planned_arrival')}</dt><dd>{date(b.arrival_date)}</dd></div></dl></Card> : <>
      <dl className="stats">
        <Stat label={t('home.live')} value={formatInt(live)} sub={`${t('flock.arrived')}: ${date(b.arrival_date)}`} />
        <Stat label={t('flock.age')} value={age === null ? '–' : t('flock.age_days', { n: age })} />
        <Stat label={t('flock.mortality')} value={formatPercent(m.percent, 2)} help={t('flock.mortality_help', { deaths: formatInt(m.deaths), total: formatInt(m.denominator) })} />
        <Stat label={t('flock.feed_used')} value={`${formatQty(netStock(feedMoves, ['issue']), 0)} kg`} sub={fedYesterday > 0 && birdsYesterday > 0 ? t('flock.feed_per_bird', { n: Math.round((fedYesterday * 1000) / birdsYesterday) }) : undefined} />
        {layRate.percent !== null && <Stat label={t('flock.hen_day')} value={layRate.percent.toFixed(1)} help={t('flock.hen_day_help', { days: layRate.days })} />}
      </dl>
      {points.length > 1 && <Card><CountLine points={points} label={t('flock.trend')} /></Card>}
      {pnl && <Card title={t('fin.pnl')} actions={<a href={`#/reports/batch_pnl/${id}`}>{t('act.view_all')}</a>}><dl className="money-lines"><div><dt>{t('fin.revenue')}</dt><dd>{formatInt(pnl.revenue)}</dd></div><div><dt>{t('fin.costs')}</dt><dd>{formatInt(pnl.totalCosts)}</dd></div><div className="sum"><dt>{t('fin.result')} (TZS)</dt><dd>{formatInt(pnl.result)}</dd></div></dl>{pnl.uncostedItems.length > 0 && <Note tone="warn">{t('fin.uncosted', { items: pnl.uncostedItems.join(', ') })}</Note>}{pnl.unallocatedCosts > 0 && <p className="hint">{t('fin.unallocated', { amount: formatInt(pnl.unallocatedCosts) })}</p>}</Card>}
      {b.status === 'active' && can('flock.manage') && <div className="row"><Button onClick={() => setOpen('transfer')}>{t('flock.transfer')}</Button><Button onClick={() => setOpen('count')}>{t('flock.count_fix')}</Button><Button onClick={() => setOpen('close')}>{t('flock.close')}</Button></div>}
      <Card title={t('flock.history')}>{history.length === 0 ? <Empty>{t('flock.no_history')}</Empty> : <DataTable label={t('flock.history')} head={[{ title: t('f.date') }, { title: t('f.record') }, { title: t('f.quantity'), num: true }, { title: t('f.action') }]} rows={history.slice(0, 60).map((h) => [date(h.date), <><span className={h.gone ? 'struck' : ''}>{h.label}</span>{h.note && <><br /><span className="hint">{h.note}</span></>}</>, <span className={h.gone ? 'struck' : ''}>{h.value}</span>, h.gone ? <Badge>{t('mv.corrected')}</Badge> : h.fix && can('flock.manage') && b.status === 'active' ? <Button kind="quiet" onClick={() => setOpen(h.fix)}>{t('act.correct')}</Button> : ''])} />}</Card>
    </>}
    <Attachments table="flock_batches" id={id} />
    {open === 'edit' && <BatchForm batch={b} onClose={close} />}
    {open === 'arrival' && <Arrival batch={b} onClose={close} />}
    {open === 'transfer' && <Transfer batch={b} onClose={close} />}
    {open === 'count' && <CountFix batch={b} live={live} onClose={close} />}
    {open === 'close' && <Sheet title={t('flock.close')} onClose={close}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.closeBatch(actor, id)).then((ok) => ok && close()) }}><Note>{t('flock.close_note')}</Note><FormFoot onCancel={close} busy={busy} error={error} label={t('flock.close')} /></form></Sheet>}
    {open && typeof open === 'object' && <CorrectSheet title={t('act.correct')} note={t('mv.correct_note')} busy={busy} error={error} onClose={close} onSave={(reason) => run(() => ('bird' in open ? c.reverseBirds(actor, open.bird.id, reason) : c.reverseEggs(actor, open.egg.id, reason))).then((ok) => { if (ok) close() })} />}
  </Page>
}

export function Arrival({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const { t, actor, today, data } = useApp()
  const can = useCan()
  const methods = useMethods()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ date: today, received: '', hatch: '', chicks: '', typed: false, transport: '', due: '', paid: true, method: 'cash' as c.ArrivalInput['method'] })
  const order = data.orders.find((o) => o.kind === 'chicks' && o.status === 'ordered' && o.lines.some((l) => l.batch_id === batch.id))
  const price = order?.lines.find((l) => l.batch_id === batch.id)?.unit_price_tzs ?? null
  const deposit = order ? depositUse(data.expenses, data.payments).unused.get(order.id) ?? 0 : 0
  // The agreed price is a starting point; the invoice decides.
  const received = (v: string) => { set('received')(v); if (!f.typed && price !== null) { const n = Number(v.replaceAll(',', '')); set('chicks')(n > 0 && Number.isInteger(n) ? String(n * price) : '') } }
  return <Sheet title={`${t('flock.arrival')}: ${batch.code}`} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.recordArrival(actor, { batchId: batch.id, date: read.date(f.date, t('f.date')), received: read.int(f.received, t('flock.received')), hatchDate: f.hatch || null, chickCost: read.int(f.chicks, t('flock.chick_cost'), 0), transportCost: read.int(f.transport, t('flock.transport_cost'), 0), paid: f.paid, method: f.method, dueDate: f.paid ? null : f.due || null })).then((ok) => ok && onClose()) }}>
    <NumField label={t('flock.received')} hint={`${t('flock.arrival_note')} (${t('flock.ordered')}: ${formatInt(batch.birds_ordered + batch.extra_birds)})`} value={f.received} onChange={received} />
    {order && <Note>{t('po.arrival_note', { order: order.order_no, supplier: data.suppliers.find((s) => s.id === order.supplier_id)?.name ?? '' })}{deposit > 0 && ` ${t('po.advance_used', { amount: formatInt(deposit) })}`}</Note>}
    <div className="two"><TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /><TextField type="date" max={f.date} optional label={t('flock.hatched')} value={f.hatch} onChange={set('hatch')} /></div>
    {can('finance') && <><div className="two"><NumField optional label={t('flock.chick_cost')} value={f.chicks} onChange={(v) => { set('typed')(true); set('chicks')(v) }} /><NumField optional label={t('flock.transport_cost')} value={f.transport} onChange={set('transport')} /></div><Check label={t('flock.paid_now')} value={f.paid} onChange={set('paid')} />{f.paid ? <Select label={t('f.method')} value={f.method} onChange={set('method')} options={methods} /> : <TextField type="date" optional label={t('po.due')} value={f.due} onChange={set('due')} />}</>}
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function Transfer({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const { t, actor, today, data } = useApp()
  const { busy, error, run } = useAction(t)
  const others = data.batches.filter((b) => b.status === 'active' && b.id !== batch.id)
  const { f, set } = useForm({ to: others[0]?.id ?? '', quantity: '', date: today, notes: '' })
  return <Sheet title={`${t('flock.transfer')}: ${batch.code}`} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.transferBirds(actor, { from: batch.id, to: read.text(f.to, t('flock.to_batch')), quantity: read.int(f.quantity, t('f.quantity')), date: read.date(f.date, t('f.date')), notes: f.notes })).then((ok) => ok && onClose()) }}>
    <WithdrawalNotes batchId={batch.id} />
    <Select label={t('flock.to_batch')} value={f.to} onChange={set('to')} options={others.length ? others.map((b) => [b.id, b.code] as const) : [['', t('f.none')]]} />
    <div className="two"><NumField label={t('f.quantity')} value={f.quantity} onChange={set('quantity')} /><TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /></div>
    <TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function CountFix({ batch, live, onClose }: { batch: Batch; live: number; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ counted: '', reason: '' })
  return <Sheet title={t('flock.count_fix')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.adjustBirdCount(actor, { batchId: batch.id, counted: read.int(f.counted, t('flock.counted')), reason: f.reason })).then((ok) => ok && onClose()) }}><Note>{t('flock.count_note', { n: formatInt(live) })}</Note><NumField label={t('flock.counted')} value={f.counted} onChange={set('counted')} /><TextField label={t('f.reason')} value={f.reason} onChange={set('reason')} /><FormFoot onCancel={onClose} busy={busy} error={error} /></form></Sheet>
}
