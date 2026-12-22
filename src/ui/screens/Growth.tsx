import { useState } from 'react'
import { read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Check, Choice, CorrectSheet, DataTable, Empty, FormFoot, LinkButton, Note, NumField, opt, Page, Select, Sheet, Stat, TextField, useDate } from '../kit'
import { GrowthLine } from '../charts'
import * as c from '../../data/commands'
import { newId } from '../../data/db'
import { eggFeedConversion, eggWeighings, MIN_EGGS } from '../../domain/eggs'
import { addDays, daysBetween } from '../../domain/dates'
import { againstTarget, dailyGain, feedConversion, targetAt, weighings, type Against, type Fcr, type Weighing } from '../../domain/growth'
import { formatInt, parseNumber, toMilli } from '../../domain/units'
import { fcrReason } from '../../reports/build'
import { GROUPS, PROFILE_STATUS, type Batch, type EggWeight, type GrowthProfile, type WeightSample } from '../../domain/schemas'

const kg = (g: number) => (g / 1000).toFixed(g < 1000 ? 3 : 2)
const kgText = (g: number) => `${kg(g)} kg`

export function Growth({ batchId }: { batchId?: string }) {
  const { t, data } = useApp()
  const can = useCan()
  const date = useDate()
  const [open, setOpen] = useState<GrowthProfile | 'new' | null>(null)
  if (batchId) return <FlockGrowth id={batchId} />
  const flocks = data.batches.filter((b) => b.status === 'active' || data.weights.some((w) => w.batch_id === b.id)).sort((a, b) => a.code.localeCompare(b.code))
  return <Page title={t('nav.growth')}>
    <Card title={t('nav.flocks')}>{flocks.length === 0 ? <Empty>{t('hl.no_flocks')}</Empty> : <ul className="list">{flocks.map((b) => {
      const last = weighings(b.id, data.weights).at(-1)
      return <li key={b.id}><a className={`item g-${b.production_group}`} href={`#/growth/${b.id}`}><span><strong><i className="dot" />{b.code}</strong><br /><span className="hint">{last ? date(last.date) : t('gr.none')}</span></span><span className="end">{last && kgText(last.averageG)}<br />{last && <State against={againstTarget(b, last, profileOf(b, data.profiles))} />}</span></a></li>
    })}</ul>}</Card>
    <Card title={t('gr.targets')} actions={can('flock.manage') && <Button kind="quiet" onClick={() => setOpen('new')}>+ {t('gr.new_target')}</Button>}>
      {data.profiles.length === 0 ? <Empty>{t('gr.no_targets')}</Empty> : <ul className="list">{data.profiles.map((p) => <li key={p.id}><button className="item" disabled={!can('flock.manage')} onClick={() => setOpen(p)}><span><strong>{p.name}</strong><br /><span className="hint">{[t(`grp.${p.production_group}`), p.source, p.checked_on && `${t('gr.checked')}: ${date(p.checked_on)}`, !p.active && t('gr.off')].filter(Boolean).join(' · ')}</span></span><span className="end"><Badge tone={p.status === 'verified' ? 'good' : p.status === 'illustrative' ? 'warn' : 'plain'}>{t(`gr.status.${p.status}`)}</Badge></span></button></li>)}</ul>}
      <p className="hint">{t('gr.targets_note')}</p></Card>
    {open && <TargetForm profile={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
  </Page>
}
const profileOf = (b: Batch, all: readonly GrowthProfile[]) => all.find((p) => p.id === b.growth_profile_id)
function State({ against }: { against: Against | null }) {
  const { t } = useApp()
  return against && <Badge tone={against.state === 'below' ? 'warn' : against.state === 'within' ? 'good' : 'plain'}>{t(`gr.${against.state}`)}</Badge>
}

function FlockGrowth({ id }: { id: string }) {
  const { t, data, actor } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'weigh' | 'hatch' | WeightSample | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const b = data.batches.find((x) => x.id === id)
  if (!b) return <Page title={t('nav.growth')} back="/growth"><Empty>{t('err.not_found')}</Empty></Page>
  const all = weighings(id, data.weights)
  const last = all.at(-1)
  const previous = all.at(-2)
  const profile = profileOf(b, data.profiles)
  const against = last ? againstTarget(b, last, profile) : null
  const gain = last && previous ? dailyGain(id, previous, last, data.birds) : null
  // Without a hatch date the chart counts days from the first weighing, and no target can be compared.
  const zero = b.hatch_date ?? all[0]?.date
  const day = (d: string) => daysBetween(zero!, d)
  const ends = last ? [day(all[0]!.date), Math.max(day(last.date), profile && b.hatch_date ? [...profile.points].sort((x, y) => x.age_days - y.age_days).find((x) => x.age_days > day(last.date))?.age_days ?? 0 : 0)] : []
  const target = profile && b.hatch_date ? [...new Set([...ends, ...profile.points.map((x) => x.age_days)])].filter((d) => d >= ends[0]! && d <= ends[1]!).sort((x, y) => x - y).flatMap((d) => { const r = targetAt(profile, d); return r ? [{ day: d, ...r }] : [] }) : []
  const choices = data.profiles.filter((p) => p.id === b.growth_profile_id || (p.active && p.production_group === b.production_group))
  return <Page title={`${t('gr.title')}: ${b.code}`} back="/growth" actions={b.status === 'active' && can('weigh.write') ? <Button kind="primary" onClick={() => setOpen('weigh')}>{t('gr.record')}</Button> : undefined}>
    {!last ? <Card><Empty>{t('gr.start')}</Empty></Card> : <>
      <dl className="stats">
        <Stat label={t('gr.average')} value={kgText(last.averageG)} sub={<>{date(last.date)} · {t('gr.sample_n', { n: formatInt(last.birds) })}</>} />
        <Stat label={t('gr.gain')} value={gain === null ? '–' : t('gr.g_day', { n: gain.toFixed(1).replace('-', '−') })} sub={previous ? gain === null ? t('gr.not_comparable') : t('gr.since', { date: date(previous.date) }) : t('gr.one_only')} />
        <Stat label={t('gr.uniformity')} value={last.uniformity === null ? '–' : `${Math.round(last.uniformity)}%`} help={t(last.uniformity === null ? 'gr.uniformity_none' : 'gr.uniformity_help')} />
      </dl>
      <Card><GrowthLine points={all.map((w) => ({ day: day(w.date), grams: w.averageG, date: w.date }))} target={target} labels={{ title: t('gr.chart'), weighed: t('gr.average'), target: t('gr.target'), day: (n) => t('home.days', { n }), kg: kgText }} />
        {against && <p><State against={against} /> {t('gr.target_range', { low: kg(against.low), high: kg(against.high), name: profile!.name })}</p>}
        {profile && b.hatch_date && !against && <p className="hint">{t('gr.outside')}</p>}
        {profile?.status === 'illustrative' && <Note tone="warn">{t('gr.illustrative_note')}</Note>}</Card>
    </>}
    <Card title={t('gr.target')}>
      {can('flock.manage') ? <Select label={t('gr.choose')} value={b.growth_profile_id ?? ''} onChange={(v) => void run(() => c.chooseProfile(actor, id, v || null))} options={[['', t('f.none')], ...choices.map((p) => [p.id, `${p.name} (${t(`gr.status.${p.status}`)})`] as const)]} /> : <p>{profile?.name ?? t('f.none')}</p>}
      {choices.length === 0 && <p className="hint"><a href="#/growth">{t('gr.add_first')}</a></p>}
      {!b.hatch_date && <Note>{t('gr.need_hatch')}</Note>}
      {can('flock.manage') && !b.hatch_date && <div><Button onClick={() => setOpen('hatch')}>{t('gr.enter_hatch')}</Button></div>}
    </Card>
    <Card title={t('gr.fcr')}>
      {previous && last && all.length > 2 && <FcrLines title={t('gr.last_two')} r={feedConversion(id, data, previous.date, last.date)} />}
      <FcrLines title={t('gr.whole')} r={feedConversion(id, data)} />
      <details><summary>{t('gr.how')}</summary><div className="stack"><p>{t('gr.def_live')}</p><p>{t('gr.def_adjusted')}</p><p>{t('gr.def_period')}</p></div></details>
      {data.farm.production_system !== 'intensive' && <p className="hint">{t('gr.scavenge')}</p>}
    </Card>
    {last && <Card title={t('gr.weighings')} actions={<a href="#/reports/growth">{t('nav.reports')}</a>}><DataTable label={t('gr.weighings')} head={[{ title: t('f.date') }, { title: t('gr.birds'), num: true }, { title: t('gr.avg_kg'), num: true }, { title: t('f.notes') }, { title: t('f.action') }]} rows={data.weights.filter((w) => w.batch_id === id && !w.reverses_id).sort((x, y) => y.sample_date.localeCompare(x.sample_date) || y.created_at.localeCompare(x.created_at)).map((w) => {
      const gone = data.weights.some((x) => x.reverses_id === w.id)
      const s = (x: string) => <span className={gone ? 'struck' : ''}>{x}</span>
      return [s(date(w.sample_date)), s(formatInt(w.birds)), s(kg(w.total_g / w.birds)), [t(`gr.method.${w.method}`), w.scale, w.observer, w.notes].filter(Boolean).join(' · '), gone ? <Badge>{t('mv.corrected')}</Badge> : can('flock.manage') ? <Button kind="quiet" label={`${t('act.correct')}: ${date(w.sample_date)}`} onClick={() => setOpen(w)}>{t('act.correct')}</Button> : '']
    })} /></Card>}
    {(data.eggs.some((e) => e.batch_id === id) || data.eggWeights.some((e) => e.batch_id === id)) && <EggWeights batch={b} />}
    <div><LinkButton to={`/flock/${id}`}>{t('hl.flock_page')}</LinkButton></div>
    {open === 'weigh' && <WeighForm batch={b} previous={last} onClose={close} />}
    {open === 'hatch' && <HatchForm batch={b} onClose={close} />}
    {open && typeof open === 'object' && <CorrectSheet title={t('act.correct')} note={t('mv.correct_note')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.reverseWeighing(actor, open.id, r)).then((ok) => { if (ok) close() })} />}
  </Page>
}

function EggWeights({ batch }: { batch: Batch }) {
  const { t, data, actor, today } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'weigh' | EggWeight | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const last = eggWeighings(batch.id, data.eggWeights).at(-1)
  const r = eggFeedConversion(batch.id, data, addDays(today, -30), today)
  const rows = data.eggWeights.filter((w) => w.batch_id === batch.id && !w.reverses_id).sort((x, y) => y.sample_date.localeCompare(x.sample_date) || y.created_at.localeCompare(x.created_at))
  return <Card title={t('ew.title')} actions={batch.status === 'active' && can('weigh.write') && <Button kind="quiet" onClick={() => setOpen('weigh')}>+ {t('ew.record')}</Button>}>
    {last && <p><strong>{t('ew.grams', { g: last.averageG.toFixed(1) })}</strong> <span className="hint">{date(last.date)} · {t('ew.n', { n: formatInt(last.eggs) })}</span></p>}
    {r.ok ? <><dl className="money-lines"><div><dt>{t('gr.feed_kg')}</dt><dd>{formatInt(r.feedKg)} kg</dd></div><div><dt>{t('ew.egg_kg')}</dt><dd>{formatInt(r.eggKg)} kg</dd></div><div className="sum"><dt>{t('ew.ratio')}</dt><dd>{r.ratio.toFixed(2)}</dd></div></dl><p className="hint">{t('ew.basis', { days: r.days })} {t('ew.how')}</p></> : <Note>{t('gr.insufficient')} {t(`ew.no.${r.reason}`)}</Note>}
    {rows.length > 0 && <ul className="list">{rows.slice(0, 60).map((w) => { const gone = data.eggWeights.some((x) => x.reverses_id === w.id); return <li key={w.id}><div className="item"><span className={gone ? 'struck' : ''}><strong>{date(w.sample_date)}: {t('ew.grams', { g: (w.total_g / w.eggs).toFixed(1) })}</strong><br /><span className="hint">{[t('ew.n', { n: formatInt(w.eggs) }), w.scale, w.notes].filter(Boolean).join(' · ')}</span></span><span className="end">{gone ? <Badge>{t('mv.corrected')}</Badge> : can('flock.manage') && <Button kind="quiet" label={`${t('act.correct')}: ${date(w.sample_date)}`} onClick={() => setOpen(w)}>{t('act.correct')}</Button>}</span></div></li> })}</ul>}
    {open === 'weigh' && <EggWeighForm batch={batch} onClose={close} />}
    {open && typeof open === 'object' && <CorrectSheet title={t('act.correct')} note={t('mv.correct_note')} busy={busy} error={error} onClose={close} onSave={(reason) => run(() => c.reverseEggWeight(actor, open.id, reason)).then((ok) => { if (ok) close() })} />}
  </Card>
}
function EggWeighForm({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const { t, actor, today, notify } = useApp()
  const { busy, error, run } = useAction(t)
  const [id] = useState(newId)
  const { f, set } = useForm({ date: today, eggs: '30', total: '', tray: '', scale: '', notes: '' })
  const eggs = parseNumber(f.eggs) ?? 0, grams = (parseNumber(f.total) ?? 0) - (parseNumber(f.tray || '0') ?? 0)
  return <Sheet title={`${t('ew.record')}: ${batch.code}`} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    await c.recordEggWeight(actor, { id, batchId: batch.id, date: read.date(f.date, t('f.date')), eggs: read.int(f.eggs, t('ew.eggs')), totalG: Math.round(read.number(f.total, t('ew.total'))) - Math.round(read.number(f.tray || '0', t('ew.tray'))), scale: f.scale, notes: f.notes })
    notify(t('act.saved'))
  }).then((ok) => ok && onClose()) }}>
    <Note>{t('ew.tip', { n: MIN_EGGS })}</Note>
    <TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /><NumField label={t('ew.eggs')} value={f.eggs} onChange={set('eggs')} />
    <div className="two"><NumField label={t('ew.total')} value={f.total} onChange={set('total')} /><NumField optional label={t('ew.tray')} hint={t('ew.tray_help')} value={f.tray} onChange={set('tray')} /></div>
    {eggs > 0 && grams > 0 && <p role="status">{t('ew.grams', { g: (grams / eggs).toFixed(1) })}</p>}
    <TextField optional label={t('gr.scale')} value={f.scale} onChange={set('scale')} /><TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

function FcrLines({ title, r }: { title: string; r: Fcr }) {
  const { t } = useApp()
  const date = useDate()
  return <div className="entry"><p><strong>{title}</strong>{r.from && r.to && <><br /><span className="hint">{date(r.from)} – {date(r.to)}</span></>}</p>
    {!r.ok ? <Note>{t('gr.insufficient')} {fcrReason(r, t)}</Note> : <><dl className="money-lines">
      <div><dt>{t('gr.feed_kg')}</dt><dd>{formatInt(r.feedKg)} kg</dd></div><div><dt>{t('gr.gain_kg')}</dt><dd>{formatInt(r.gainKg)} kg</dd></div>
      <div className="sum"><dt>{t('gr.fcr_live')}</dt><dd>{r.fcr.toFixed(2)}</dd></div><div><dt>{t('gr.fcr_adjusted')}</dt><dd>{r.adjusted.toFixed(2)}</dd></div></dl>
      <p className="hint">{t('gr.fcr_estimate')}{r.estimated && ` ${t('gr.fcr_sold')}`}</p></>}</div>
}

/** Splits typed weights on spaces, new lines, commas or semicolons. */
function parseWeights(text: string, unit: 'kg' | 'g'): (number | null)[] {
  return text.split(/[\s,;]+/).filter(Boolean).map((x) => { const n = parseNumber(x); return n === null ? null : unit === 'kg' ? toMilli(n) : Math.round(n) })
}
function WeighForm({ batch, previous, onClose }: { batch: Batch; previous?: Weighing; onClose: () => void }) {
  const { t, actor, today, notify } = useApp()
  const { busy, error, run } = useAction(t)
  const [id] = useState(newId)
  const { f, set } = useForm({ date: today, method: 'group' as WeightSample['method'], birds: '', total: '', crate: '', unit: 'g' as 'kg' | 'g', each: '', scale: '', observer: '', notes: '' })
  const list = parseWeights(f.each, f.unit)
  const net = (parseNumber(f.total) ?? 0) - (parseNumber(f.crate || '0') ?? 0)
  const n = f.method === 'group' ? parseNumber(f.birds) ?? 0 : list.length
  const average = n > 0 ? (f.method === 'group' ? (net * 1000) / n : list.every((x) => x !== null) ? list.reduce((a, x) => a + x!, 0) / n : 0) : 0
  return <Sheet title={`${t('gr.record')}: ${batch.code}`} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    const common = { id, batchId: batch.id, date: read.date(f.date, t('f.date')), scale: f.scale, observer: f.observer, notes: f.notes }
    if (f.method === 'group') {
      const totalG = read.milli(f.total, t('gr.total_kg')) - read.milli(f.crate, t('gr.crate_kg'), 0)
      await c.recordWeighing(actor, { ...common, weightsG: null, birds: read.int(f.birds, t('gr.birds')), totalG })
    } else await c.recordWeighing(actor, { ...common, weightsG: list.map((x, i) => x ?? read.number('x', `${t('gr.each')} (${i + 1})`)), birds: 0, totalG: 0 })
    notify(t('act.saved'))
  }).then((ok) => ok && onClose()) }}>
    <Note>{t('gr.weigh_tip')}</Note>
    <TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} />
    <Choice label={t('gr.method')} value={f.method} onChange={set('method')} options={opt(['group', 'individual'] as const, (m) => t(`gr.method.${m}`))} />
    {f.method === 'group' ? <><NumField label={t('gr.birds')} value={f.birds} onChange={set('birds')} /><div className="two"><NumField decimal label={t('gr.total_kg')} value={f.total} onChange={set('total')} /><NumField decimal optional label={t('gr.crate_kg')} hint={t('gr.crate_help')} value={f.crate} onChange={set('crate')} /></div></>
      : <><Choice label={t('f.unit')} value={f.unit} onChange={set('unit')} options={[['g', 'g'], ['kg', 'kg']]} /><TextField multiline label={t('gr.each')} hint={t('gr.each_help')} value={f.each} onChange={set('each')} /></>}
    {average > 0 && <p role="status">{t('gr.preview', { n, kg: kg(average) })}{previous && ` ${t('gr.before', { kg: kg(previous.averageG) })}`}</p>}
    <div className="two"><TextField optional label={t('gr.scale')} value={f.scale} onChange={set('scale')} /><TextField optional label={t('gr.observer')} value={f.observer} onChange={set('observer')} /></div>
    <TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function HatchForm({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ hatch: '' })
  const { id, status: _s, farm_id: _f, created_at: _c, updated_at: _u, created_by: _cb, updated_by: _ub, version: _v, ...fields } = batch
  return <Sheet title={t('gr.enter_hatch')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.saveBatch(actor, id, { ...fields, hatch_date: read.date(f.hatch, t('flock.hatched')) })).then((ok) => ok && onClose()) }}>
    <TextField type="date" max={batch.arrival_date ?? undefined} label={t('flock.hatched')} hint={t('gr.hatch_help')} value={f.hatch} onChange={set('hatch')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

const row = () => ({ age: '', low: '', high: '' })
function TargetForm({ profile, onClose }: { profile: GrowthProfile | null; onClose: () => void }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set, setAll } = useForm({ name: profile?.name ?? '', group: profile?.production_group ?? ('broiler' as GrowthProfile['production_group']), source: profile?.source ?? '', status: profile?.status ?? ('user_entered' as GrowthProfile['status']), checked: profile?.checked_on ?? '', notes: profile?.notes ?? '', active: profile?.active ?? true,
    points: profile ? profile.points.map((p) => ({ age: String(p.age_days), low: String(p.low_g / 1000), high: String(p.high_g / 1000) })) : [row(), row()] })
  const change = (i: number, patch: Partial<ReturnType<typeof row>>) => set('points')(f.points.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  // The only curve offered: the wide range given in the project brief. It is not a standard for any strain.
  const example = () => setAll((o) => ({ ...o, name: o.name || t('gr.example_name'), group: 'broiler', source: t('gr.example_source'), status: 'illustrative', points: [{ age: '42', low: '1.8', high: '2.2' }, { age: '49', low: '1.8', high: '2.2' }] }))
  return <Sheet title={profile?.name ?? t('gr.new_target')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.saveProfile(actor, profile?.id ?? null, {
    name: read.text(f.name, t('f.name')), production_group: f.group, source: read.text(f.source, t('gr.source')), status: f.status, checked_on: f.checked || null, notes: f.notes, active: f.active,
    points: f.points.filter((p) => p.age.trim() || p.low.trim() || p.high.trim()).map((p) => ({ age_days: read.int(p.age, t('gr.age')), low_g: read.milli(p.low, t('gr.low')), high_g: read.milli(p.high, t('gr.high')) })),
  })).then((ok) => ok && onClose()) }}>
    <Note>{t('gr.targets_note')}</Note>
    {!profile && <div><Button onClick={example}>{t('gr.example')}</Button></div>}
    <TextField label={t('f.name')} hint={t('gr.name_help')} value={f.name} onChange={set('name')} />
    <Select label={t('flock.group')} value={f.group} onChange={set('group')} options={opt(GROUPS, (g) => t(`grp.${g}`))} />
    <TextField label={t('gr.source')} hint={t('gr.source_help')} value={f.source} onChange={set('source')} />
    <Choice label={t('f.status')} value={f.status} onChange={set('status')} options={opt(PROFILE_STATUS, (s) => t(`gr.status.${s}`))} />
    <TextField type="date" max={today} optional={f.status !== 'verified'} label={t('gr.checked')} value={f.checked} onChange={set('checked')} />
    {f.points.map((p, i) => <fieldset key={i}><legend>{t('gr.point', { n: i + 1 })}</legend><div className="three"><NumField label={t('gr.age')} value={p.age} onChange={(v) => change(i, { age: v })} /><NumField decimal label={t('gr.low')} value={p.low} onChange={(v) => change(i, { low: v })} /><NumField decimal label={t('gr.high')} value={p.high} onChange={(v) => change(i, { high: v })} /></div></fieldset>)}
    <div><Button onClick={() => set('points')([...f.points, row()])}>+ {t('gr.add_point')}</Button></div><p className="hint">{t('gr.points_help')}</p>
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />{profile && <Check label={t('gr.active')} value={f.active} onChange={set('active')} />}
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
