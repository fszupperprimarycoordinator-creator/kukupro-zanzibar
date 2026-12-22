import { useState } from 'react'
import { read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Check, Choice, CorrectSheet, Empty, FormFoot, LinkButton, Note, NumField, opt, Page, Select, Sheet, TextField, useDate } from '../kit'
import { Attachments } from './Documents'
import * as c from '../../data/commands'
import { ageInDays } from '../../domain/flock'
import { heldByFlock, heldEggs, isEggItem, restrictionsOn, type Use } from '../../domain/health'
import { lotsOnHand, stockOnHand } from '../../domain/inventory'
import { addDays } from '../../domain/dates'
import { formatInt, formatQty, toMilli } from '../../domain/units'
import { withdrawalText } from '../../reports/build'
import { SYMPTOMS, type Batch, type HealthEvent, type HealthPlan, type Treatment } from '../../domain/schemas'

/** What may not be sold from a flock today, in words. Shows nothing when there is no restriction. */
export function WithdrawalNotes({ batchId }: { batchId: string }) {
  const { t, data, today } = useApp()
  const date = useDate()
  const batch = data.batches.find((b) => b.id === batchId)
  return batch && <>{restrictionsOn(batch, today, data).map(({ use, restriction: r }) => <Note tone="warn" key={use}>{t(`at.withdrawal_${r.rule}`, { subject: batch.code, use: t(`hl.use.${use}`), product: r.treatment.product, date: date(r.until) })}</Note>)}</>
}

type Open = { form: 'signs' | 'professional' | 'treatment' | 'plan' } | { give: HealthPlan } | { finish: HealthPlan } | { edit: HealthPlan } | { period: Treatment }
  | { voidEvent: HealthEvent } | { voidTreatment: Treatment } | { cancelPlan: HealthPlan } | { discard: number } | { explain: number }
export function Health({ batchId }: { batchId?: string }) {
  const { t, data, actor, today } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const batches = data.batches.filter((b) => b.status !== 'planned').sort((a, b) => a.code.localeCompare(b.code))
  const active = data.batches.filter((b) => b.status === 'active')
  const batch = data.batches.find((b) => b.id === batchId)
  if (batchId && !batch) return <Page title={t('nav.health')} back="/health"><Empty>{t('err.not_found')}</Empty></Page>
  const mine = (r: { batch_id: string }) => !batch || r.batch_id === batch.id
  const code = (id: string) => data.batches.find((b) => b.id === id)?.code ?? ''
  const plans = data.plans.filter((p) => mine(p) && p.status === 'planned').sort((a, b) => a.due_date.localeCompare(b.due_date))
  const timeline = [
    ...data.treatments.filter(mine).map((x) => ({ at: x.start_date, created: x.created_at, treatment: x, event: null })),
    ...data.healthEvents.filter(mine).map((x) => ({ at: x.event_date, created: x.created_at, treatment: null, event: x })),
  ].sort((a, b) => b.at.localeCompare(a.at) || b.created.localeCompare(a.created)).slice(0, 60)
  const canAdd = batch ? batch.status === 'active' : active.length > 0
  const eggs = data.items.find(isEggItem)
  const held = batch && eggs && can('stock.manage') ? heldEggs(batch.id, data) : 0
  const missing = held > 0 ? Math.min(held, heldByFlock(data).reduce((s, h) => s + h.milli, 0) - Math.max(0, stockOnHand(data.stock.filter((m) => m.item_id === eggs!.id)))) : 0
  const correct = (title: string, note: string, save: (r: string) => Promise<unknown>) => <CorrectSheet title={title} label={title} note={note} busy={busy} error={error} onClose={close} onSave={(r) => run(() => save(r)).then((ok) => { if (ok) close() })} />

  return <Page title={batch ? `${t('hl.title')}: ${batch.code}` : t('nav.health')} back={batch ? '/health' : undefined}>
    {!batch && <Card title={t('nav.flocks')}>{batches.length === 0 ? <Empty>{t('hl.no_flocks')}</Empty> : <ul className="list">{batches.filter((b) => b.status === 'active' || data.treatments.some((x) => x.batch_id === b.id)).map((b) => {
      const waits = restrictionsOn(b, today, data)
      return <li key={b.id}><a className={`item g-${b.production_group}`} href={`#/health/${b.id}`}><strong><i className="dot" />{b.code}</strong><span className="end">{waits.length > 0 && <Badge tone="warn">{t('hl.not_for_sale', { what: waits.map((w) => t(`hl.use.${w.use}`)).join(', ') })}</Badge>} ›</span></a></li>
    })}</ul>}</Card>}
    {batch && <WithdrawalNotes batchId={batch.id} />}
    {held > 0 && <Card title={t('hl.held')}><p>{t('hl.held_text', { n: formatQty(held) })}</p>{missing > 0 && <Note tone="warn">{t('hl.held_gone', { n: formatQty(missing) })}</Note>}
      <div className="row"><Button onClick={() => setOpen({ discard: held })}>{t('hl.discard')}</Button>{missing > 0 && <Button onClick={() => setOpen({ explain: missing })}>{t('hl.explain')}</Button>}</div></Card>}
    {canAdd && <div className="row">
      {can('health.treat') && <Button kind="primary" onClick={() => setOpen({ form: 'treatment' })}>{t('hl.record_treatment')}</Button>}
      {can('health.signs') && <Button onClick={() => setOpen({ form: 'signs' })}>{t('hl.report_signs')}</Button>}
      {can('health.advise') && <Button onClick={() => setOpen({ form: 'professional' })}>{t('hl.vet_note')}</Button>}
      {can('health.treat') && <Button onClick={() => setOpen({ form: 'plan' })}>{t('hl.add_plan')}</Button>}
    </div>}
    <Card title={t('hl.plans')}>{plans.length === 0 ? <Empty>{t('hl.no_plans')}</Empty> : <ul className="list">{plans.map((p) => {
      const b = data.batches.find((x) => x.id === p.batch_id)!
      const age = ageInDays(b, p.due_date)
      return <li key={p.id}><div className="item"><span><strong>{p.title}</strong><br /><span className="hint">{[!batch && b.code, t(`hl.kind.${p.kind}`), date(p.due_date), age !== null && age >= 0 && t('home.days', { n: age }), p.responsible, p.protocol_ref, p.notes].filter(Boolean).join(' · ')}</span></span>
        <span className="end">{p.due_date < today ? <Badge tone="bad">{t('hl.late')}</Badge> : p.due_date <= addDays(today, 7) ? <Badge tone="warn">{t('hl.soon')}</Badge> : null}</span></div>
        {can('health.treat') && <div className="row"><Button onClick={() => setOpen(p.kind === 'check' ? { finish: p } : { give: p })} label={`${t(p.kind === 'check' ? 'hl.finish' : 'hl.give')}: ${p.title}`}>{t(p.kind === 'check' ? 'hl.finish' : 'hl.give')}</Button><Button kind="quiet" label={`${t('act.edit')}: ${p.title}`} onClick={() => setOpen({ edit: p })}>{t('act.edit')}</Button><Button kind="quiet" label={`${t('hl.cancel_plan')}: ${p.title}`} onClick={() => setOpen({ cancelPlan: p })}>{t('hl.cancel_plan')}</Button></div>}</li>
    })}</ul>}<p className="hint">{t('hl.plan_note')}</p></Card>
    <Card title={t('hl.timeline')} actions={<a href="#/reports/health">{t('nav.reports')}</a>}>{timeline.length === 0 ? <Empty>{t('hl.empty')}</Empty> : <ul className="list">{timeline.map(({ treatment: x, event: e }) => (x
      ? <li key={x.id} className="entry"><p><strong className={x.status === 'void' ? 'struck' : ''}>{x.product}</strong> <Badge>{t(`cat.${x.category}`)}</Badge>{x.status === 'void' && <> <Badge>{t('hl.cancelled')}</Badge></>}<br />
        <span className="hint">{[!batch && code(x.batch_id), x.start_date === x.last_date ? date(x.start_date) : `${date(x.start_date)} – ${date(x.last_date)}`, x.purpose, x.dose, x.given_by, x.lot && `${t('stock.lot')}: ${x.lot}`].filter(Boolean).join(' · ')}</span></p>
        {x.status === 'void' ? <p className="hint">{x.void_reason}</p> : <>
          <dl className="facts"><div><dt>{t('hl.meat')}</dt><dd>{withdrawalText(x, 'meat', t, date)}</dd></div><div><dt>{t('hl.egg')}</dt><dd>{withdrawalText(x, 'egg', t, date)}</dd></div>{x.source !== 'unknown' && <div><dt>{t('hl.source')}</dt><dd>{t(`hl.source.${x.source}`)}: {x.source_ref}</dd></div>}</dl>
          {x.reaction && <p>{t('hl.reaction')}: {x.reaction}</p>}
          <div className="row">{(x.meat_rule === 'unknown' || x.egg_rule === 'unknown') && can('health.treat') && <Button kind="primary" onClick={() => setOpen({ period: x })}>{t('hl.enter_period')}</Button>}{can('health.void') && <Button kind="quiet" label={`${t('act.correct')}: ${x.product}`} onClick={() => setOpen({ voidTreatment: x })}>{t('act.correct')}</Button>}</div><Attachments bare table="treatment_records" id={x.id} /></>}</li>
      : <li key={e!.id} className="entry"><p><strong className={e!.status === 'void' ? 'struck' : ''}>{t(`hl.event.${e!.kind}`)}</strong> <Badge tone={e!.severity === 'severe' ? 'bad' : e!.severity === 'moderate' ? 'warn' : 'plain'}>{t(`hl.severity.${e!.severity}`)}</Badge>{e!.status === 'void' && <> <Badge>{t('hl.cancelled')}</Badge></>}<br />
        <span className="hint">{[!batch && code(e!.batch_id), date(e!.event_date), e!.affected_birds !== null && t('hl.affected_n', { n: formatInt(e!.affected_birds) }), e!.isolated && t('hl.isolated'), e!.professional, e!.credentials].filter(Boolean).join(' · ')}</span></p>
        {e!.status === 'void' ? <p className="hint">{e!.void_reason}</p> : <>{e!.symptoms.length > 0 && <p>{e!.symptoms.map((s) => t(`sy.${s}`)).join(', ')}</p>}{e!.notes && <p>{e!.notes}</p>}{e!.diagnosis && <p>{t('hl.diagnosis')}: {e!.diagnosis}</p>}{e!.plan && <p>{t('hl.plan_text')}: {e!.plan}</p>}
          {can('health.void') && <div><Button kind="quiet" label={`${t('act.correct')}: ${t(`hl.event.${e!.kind}`)}`} onClick={() => setOpen({ voidEvent: e! })}>{t('act.correct')}</Button></div>}<Attachments bare table="health_events" id={e!.id} /></>}</li>))}</ul>}</Card>
    <Note>{t('hl.advice')}</Note>
    {batch && <div><LinkButton to={`/flock/${batch.id}`}>{t('hl.flock_page')}</LinkButton></div>}
    {open && 'form' in open && (open.form === 'treatment' ? <TreatmentForm batches={batch ? [batch] : active} onClose={close} /> : open.form === 'plan' ? <PlanForm batches={batch ? [batch] : active} onClose={close} /> : <EventForm kind={open.form} batches={batch ? [batch] : active} onClose={close} />)}
    {open && 'give' in open && <TreatmentForm batches={active.filter((b) => b.id === open.give.batch_id)} plan={open.give} onClose={close} />}
    {open && 'edit' in open && <PlanForm batches={active.filter((b) => b.id === open.edit.batch_id)} plan={open.edit} onClose={close} />}
    {open && 'finish' in open && <FinishForm plan={open.finish} onClose={close} />}
    {open && 'period' in open && <PeriodForm treatment={open.period} onClose={close} />}
    {open && 'discard' in open && batch && <DiscardForm batch={batch} most={open.discard} onClose={close} />}
    {open && 'explain' in open && batch && <ExplainForm batch={batch} most={open.explain} onClose={close} />}
    {open && 'voidTreatment' in open && correct(t('hl.void_treatment'), t('hl.void_note'), (r) => c.voidTreatment(actor, open.voidTreatment.id, r))}
    {open && 'voidEvent' in open && correct(t('hl.void_event'), t('hl.void_event_note'), (r) => c.voidHealthEvent(actor, open.voidEvent.id, r))}
    {open && 'cancelPlan' in open && correct(t('hl.cancel_plan'), t('hl.cancel_plan_note'), (r) => c.cancelPlan(actor, open.cancelPlan.id, r))}
  </Page>
}

function BatchSelect({ batches, value, onChange }: { batches: Batch[]; value: string; onChange: (v: string) => void }) {
  const { t } = useApp()
  return batches.length > 1 ? <Select label={t('f.batch')} value={value} onChange={onChange} options={batches.map((b) => [b.id, b.code] as const)} /> : null
}
function EventForm({ kind, batches, onClose }: { kind: HealthEvent['kind']; batches: Batch[]; onClose: () => void }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ batch: batches[0]?.id ?? '', date: today, severity: 'mild' as HealthEvent['severity'], symptoms: [] as HealthEvent['symptoms'], affected: '', isolated: false, notes: '', professional: '', credentials: '', diagnosis: '', plan: '' })
  const pro = kind === 'professional'
  return <Sheet title={t(pro ? 'hl.vet_note' : 'hl.report_signs')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.recordHealthEvent(actor, {
    batch_id: f.batch, event_date: read.date(f.date, t('f.date')), kind, severity: f.severity, symptoms: f.symptoms, affected_birds: read.optionalInt(f.affected, t('hl.affected')), isolated: f.isolated, notes: f.notes,
    professional: pro ? read.text(f.professional, t('hl.professional')) : '', credentials: pro ? f.credentials : '', diagnosis: pro ? f.diagnosis : '', plan: pro ? f.plan : '',
  })).then((ok) => ok && onClose()) }}>
    <BatchSelect batches={batches} value={f.batch} onChange={set('batch')} />
    <TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} />
    {pro && <div className="two"><TextField label={t('hl.professional')} value={f.professional} onChange={set('professional')} /><TextField optional label={t('hl.credentials')} value={f.credentials} onChange={set('credentials')} /></div>}
    <Choice label={t('hl.severity')} value={f.severity} onChange={set('severity')} options={opt(['mild', 'moderate', 'severe'] as const, (s) => t(`hl.severity.${s}`))} />
    {f.severity === 'severe' && <Note tone="warn">{t('hl.severe_note')}</Note>}
    <fieldset><legend>{t('hl.symptoms')}</legend>{SYMPTOMS.map((s) => <Check key={s} label={t(`sy.${s}`)} value={f.symptoms.includes(s)} onChange={(on) => set('symptoms')(on ? [...f.symptoms, s] : f.symptoms.filter((x) => x !== s))} />)}</fieldset>
    <NumField optional label={t('hl.affected')} value={f.affected} onChange={set('affected')} /><Check label={t('hl.isolated')} value={f.isolated} onChange={set('isolated')} />
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />
    {pro ? <><TextField optional label={t('hl.diagnosis')} value={f.diagnosis} onChange={set('diagnosis')} /><TextField multiline optional label={t('hl.plan_text')} value={f.plan} onChange={set('plan')} /></> : <p className="hint">{t('hl.signs_note')}</p>}
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

interface Periods { meat: Treatment['meat_rule']; meatDays: string; egg: Treatment['egg_rule']; eggDays: string; source: Treatment['source']; ref: string }
const blankPeriods: Periods = { meat: 'unknown', meatDays: '', egg: 'unknown', eggDays: '', source: 'label', ref: '' }
/** Starts at "not known yet": days must be typed from the label or the vet's instruction. */
function PeriodFields({ value: p, onChange, only }: { value: Periods; onChange: (p: Periods) => void; only?: Use[] }) {
  const { t } = useApp()
  const rules = opt(['days', 'unknown', 'never'] as const, (r) => t(`hl.ask.${r}`))
  const uses = only ?? ['meat', 'egg']
  const known = p.meat !== 'unknown' || p.egg !== 'unknown'
  return <fieldset className="stack"><legend>{t('hl.periods')}</legend><p className="hint">{t('hl.periods_help')}</p>
    {uses.includes('meat') && <><Choice label={t('hl.meat')} value={p.meat} onChange={(v) => onChange({ ...p, meat: v })} options={rules} />{p.meat === 'days' && <NumField label={t('hl.meat_days')} value={p.meatDays} onChange={(v) => onChange({ ...p, meatDays: v })} />}</>}
    {uses.includes('egg') && <><Choice label={t('hl.egg')} value={p.egg} onChange={(v) => onChange({ ...p, egg: v })} options={rules} />{p.egg === 'days' && <NumField label={t('hl.egg_days')} value={p.eggDays} onChange={(v) => onChange({ ...p, eggDays: v })} />}</>}
    {known ? <><Choice label={t('hl.source')} value={p.source} onChange={(v) => onChange({ ...p, source: v })} options={opt(['label', 'vet'] as const, (s) => t(`hl.source.${s}`))} /><TextField label={t(p.source === 'vet' ? 'hl.source_vet' : 'hl.source_ref')} value={p.ref} onChange={(v) => onChange({ ...p, ref: v })} /></> : <Note tone="warn">{t('hl.unknown_note')}</Note>}
  </fieldset>
}
function useReadPeriods() {
  const { t } = useApp()
  return (p: Periods): c.Withdrawal => {
    const known = p.meat !== 'unknown' || p.egg !== 'unknown'
    return {
      meat_rule: p.meat, meat_days: p.meat === 'days' ? read.int(p.meatDays, t('hl.meat_days')) : null, egg_rule: p.egg, egg_days: p.egg === 'days' ? read.int(p.eggDays, t('hl.egg_days')) : null,
      source: known ? p.source : 'unknown', source_ref: known ? read.text(p.ref, t(p.source === 'vet' ? 'hl.source_vet' : 'hl.source_ref')) : '',
    }
  }
}
function TreatmentForm({ batches, plan, onClose }: { batches: Batch[]; plan?: HealthPlan; onClose: () => void }) {
  const { t, actor, today, data } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run } = useAction(t)
  const periods = useReadPeriods()
  const { f, set, setAll } = useForm({ batch: plan?.batch_id ?? batches[0]?.id ?? '', category: (plan?.kind === 'vaccine' ? 'vaccine' : 'medicine') as Treatment['category'], item: '', lotKey: '', product: plan?.title ?? '', purpose: '', start: today, last: today, dose: '', by: plan?.responsible ?? '', lot: '', expiry: '', used: '', reaction: '', next: '', periods: blankPeriods })
  const items = can('stock.manage') ? data.items.filter((i) => i.active && i.category === f.category) : []
  const item = items.find((i) => i.id === f.item)
  const lots = item ? lotsOnHand(data.stock.filter((m) => m.item_id === item.id)) : []
  const pickLot = (key: string) => { const l = lots.find((x) => `${x.lot}|${x.expiry}` === key); setAll((o) => ({ ...o, lotKey: key, lot: l?.lot ?? '', expiry: l?.expiry ?? '' })) }
  return <Sheet title={t('hl.record_treatment')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.recordTreatment(actor, {
    batchId: f.batch, category: f.category, product: read.text(f.product, t('hl.product')), purpose: f.purpose, startDate: read.date(f.start, t('hl.first_dose')), lastDate: read.date(f.last, t('hl.last_dose')), dose: f.dose, givenBy: f.by, lot: f.lot, expiryDate: f.expiry || null, reaction: f.reaction,
    used: item ? { itemId: item.id, quantityMilli: read.milli(f.used, t('hl.used', { unit: t(`unit.${item.base_unit}`) })), entered: f.used.trim() } : null, planId: plan?.id ?? null, nextDue: f.next || null, ...periods(f.periods),
  })).then((ok) => ok && onClose()) }}>
    <BatchSelect batches={batches} value={f.batch} onChange={set('batch')} />
    <Choice label={t('f.category')} value={f.category} onChange={(v) => setAll((o) => ({ ...o, category: v, item: '' }))} options={opt(['medicine', 'vaccine'] as const, (x) => t(`cat.${x}`))} />
    {items.length > 0 && <Select optional label={t('hl.from_stock')} value={f.item} onChange={(v) => setAll((o) => ({ ...o, item: v, lotKey: '', product: items.find((i) => i.id === v)?.name ?? o.product }))} options={[['', t('hl.not_stocked')], ...items.map((i) => [i.id, i.name] as const)]} />}
    <TextField label={t('hl.product')} hint={t('hl.product_help')} value={f.product} onChange={set('product')} />
    {item && <NumField decimal label={t('hl.used', { unit: t(`unit.${item.base_unit}`) })} value={f.used} onChange={set('used')} />}
    {lots.length > 0 && <Select optional label={t('stock.lots')} value={f.lotKey} onChange={pickLot} options={[['', t('f.none')], ...lots.map((l) => [`${l.lot}|${l.expiry}`, `${l.lot || t('stock.no_lot')} · ${t('stock.expires', { date: date(l.expiry) })}`] as const)]} />}
    <div className="two"><TextField type="date" max={today} label={t('hl.first_dose')} value={f.start} onChange={(v) => setAll((o) => ({ ...o, start: v, last: o.last < v ? v : o.last }))} /><TextField type="date" label={t('hl.last_dose')} hint={t('hl.last_dose_help')} value={f.last} onChange={set('last')} /></div>
    <PeriodFields value={f.periods} onChange={set('periods')} />
    <TextField multiline optional label={t('hl.dose')} hint={t('hl.dose_help')} value={f.dose} onChange={set('dose')} />
    <div className="two"><TextField optional label={t('hl.purpose')} value={f.purpose} onChange={set('purpose')} /><TextField optional label={t('hl.given_by')} value={f.by} onChange={set('by')} /></div>
    <div className="two"><TextField optional label={t('stock.lot')} value={f.lot} onChange={set('lot')} /><TextField type="date" optional label={t('stock.expiry')} value={f.expiry} onChange={set('expiry')} /></div>
    {f.expiry && f.expiry < f.start && <Note tone="warn">{t('hl.expired_note')}</Note>}
    <TextField optional label={t('hl.reaction')} value={f.reaction} onChange={set('reaction')} />
    {plan && <TextField type="date" optional label={t('hl.next_due')} value={f.next} onChange={set('next')} />}
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function PeriodForm({ treatment: x, onClose }: { treatment: Treatment; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const periods = useReadPeriods()
  const [p, setP] = useState(blankPeriods)
  const only = (['meat', 'egg'] as const).filter((u) => (u === 'meat' ? x.meat_rule : x.egg_rule) === 'unknown')
  return <Sheet title={`${t('hl.enter_period')}: ${x.product}`} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.setWithdrawal(actor, x.id, periods(p))).then((ok) => ok && onClose()) }}>
    <PeriodFields value={p} onChange={setP} only={only} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function PlanForm({ batches, plan, onClose }: { batches: Batch[]; plan?: HealthPlan; onClose: () => void }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ batch: plan?.batch_id ?? batches[0]?.id ?? '', kind: plan?.kind ?? ('vaccine' as HealthPlan['kind']), title: plan?.title ?? '', by: 'date' as 'date' | 'age', due: plan?.due_date ?? today, age: '', protocol: plan?.protocol_ref ?? '', responsible: plan?.responsible ?? '', notes: plan?.notes ?? '' })
  const hatched = batches.find((b) => b.id === f.batch)?.hatch_date
  return <Sheet title={plan?.title ?? t('hl.add_plan')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.savePlan(actor, plan?.id ?? null, {
    batch_id: f.batch, kind: f.kind, title: read.text(f.title, t('hl.plan_title')), due_date: hatched && f.by === 'age' ? addDays(hatched, read.int(f.age, t('hl.age'))) : read.date(f.due, t('hl.due')),
    protocol_ref: f.kind === 'check' ? f.protocol : read.text(f.protocol, t('hl.protocol')), responsible: f.responsible, notes: f.notes,
  })).then((ok) => ok && onClose()) }}>
    <Note>{t('hl.plan_note')}</Note>
    <BatchSelect batches={batches} value={f.batch} onChange={set('batch')} />
    <Choice label={t('f.category')} value={f.kind} onChange={set('kind')} options={opt(['vaccine', 'medicine', 'check'] as const, (k) => t(`hl.kind.${k}`))} />
    <TextField label={t('hl.plan_title')} value={f.title} onChange={set('title')} />
    {hatched && <Choice label={t('hl.due_by')} value={f.by} onChange={set('by')} options={opt(['date', 'age'] as const, (x) => t(`hl.by.${x}`))} />}
    {hatched && f.by === 'age' ? <NumField label={t('hl.age')} value={f.age} onChange={set('age')} /> : <TextField type="date" label={t('hl.due')} value={f.due} onChange={set('due')} />}
    <TextField optional={f.kind === 'check'} label={t('hl.protocol')} hint={t('hl.protocol_help')} value={f.protocol} onChange={set('protocol')} />
    <TextField optional label={t('hl.responsible')} value={f.responsible} onChange={set('responsible')} /><TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function FinishForm({ plan, onClose }: { plan: HealthPlan; onClose: () => void }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ date: today, next: '' })
  return <Sheet title={plan.title} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.finishCheck(actor, plan.id, read.date(f.date, t('hl.done_on')), f.next || null)).then((ok) => ok && onClose()) }}>
    <div className="two"><TextField type="date" max={today} label={t('hl.done_on')} value={f.date} onChange={set('date')} /><TextField type="date" optional label={t('hl.next_due')} value={f.next} onChange={set('next')} /></div><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function DiscardForm({ batch, most, onClose }: { batch: Batch; most: number; onClose: () => void }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ quantity: formatQty(most).replaceAll(',', ''), date: today, notes: '' })
  return <Sheet title={t('hl.discard')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.discardHeldEggs(actor, { batchId: batch.id, quantity: read.int(f.quantity, t('f.quantity')), date: read.date(f.date, t('f.date')), notes: f.notes })).then((ok) => ok && onClose()) }}>
    <Note>{t('hl.discard_note')}</Note><div className="two"><NumField label={t('f.quantity')} value={f.quantity} onChange={set('quantity')} /><TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /></div><TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function ExplainForm({ batch, most, onClose }: { batch: Batch; most: number; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ quantity: String(Math.floor(most / toMilli(1))), reason: '' })
  return <Sheet title={t('hl.explain')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.explainMissingEggs(actor, { batchId: batch.id, quantity: read.int(f.quantity, t('f.quantity')), reason: f.reason })).then((ok) => ok && onClose()) }}>
    <Note tone="warn">{t('hl.explain_note')}</Note><NumField label={t('f.quantity')} value={f.quantity} onChange={set('quantity')} /><TextField label={t('f.reason')} value={f.reason} onChange={set('reason')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
