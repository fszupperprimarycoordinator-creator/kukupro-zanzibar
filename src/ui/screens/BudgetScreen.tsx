import { useState } from 'react'
import { read, useAction, useApp, useForm } from '../app-context'
import { Badge, Button, Card, Check, DataTable, Empty, FormFoot, Note, NumField, opt, Page, Select, Sheet, Stat, TextField, useDate } from '../kit'
import { CashLines, MonthBars } from '../charts'
import * as c from '../../data/commands'
import { computeBudget, NO_CHANGE, SCENARIOS, WHAT_IF_KEYS, type BudgetResult } from '../../domain/budget'
import { compareBudget, KINDS } from '../../domain/forecast'
import { formatInt, formatQty, fromMilli, priceOf } from '../../domain/units'
import { CONFIDENCE, COST_TYPES, GROUPS, SECTIONS, type Budget, type BudgetLine, type Group, type GroupPlan } from '../../domain/schemas'
import { buildReport, lineLabel } from '../../reports/build'
import { download, fileName, reportPdf, reportXlsx } from '../../reports/export'

/** On a phone the row of sections scrolls sideways; keep the open one in view. */
const showTab = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'center' })
const TABS = ['summary', 'actual', 'plan', ...SECTIONS, 'whatif'] as const
type Tab = (typeof TABS)[number]
const tone = { missing: 'bad', illustrative: 'warn', user_entered: 'plain', verified_quote: 'good' } as const

export function BudgetScreen({ tab: raw, version }: { tab?: string; version?: string }) {
  const { t, lang, data, today, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const [naming, setNaming] = useState(false)
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'summary'
  const budget = data.budgets.find((b) => b.id === version) ?? data.budgets.find((b) => b.active)
  if (!budget) return <Page title={t('nav.budget')}><Empty>{t('err.not_found')}</Empty></Page>
  const lines = data.budgetLines.filter((l) => l.budget_id === budget.id && l.active)
  const result = computeBudget(budget.assumptions, lines, budget.start_date)
  const label = (x: Tab) => (x === 'summary' || x === 'actual' || x === 'plan' || x === 'whatif' ? t(`bud.${x}`) : t(`sec.${x}`))
  const suffix = budget.active ? '' : `/${budget.id}`
  const report = () => buildReport({ ...data, budgets: [{ ...budget, active: true }] }, { id: 'budget', from: today, to: today }, t)
  return <Page title={t('nav.budget')} actions={<><Button disabled={busy} onClick={() => void run(async () => { const r = report(); download(await reportPdf(r, t, lang), fileName(r, 'pdf')) })}>{t('act.pdf')}</Button><Button disabled={busy} onClick={() => void run(async () => { const r = report(); download(await reportXlsx(r, t), fileName(r, 'xlsx')) })}>{t('act.xlsx')}</Button></>}>
    <Note>{t('bud.disclaimer')}</Note>
    {!budget.active && <Note tone="warn">{budget.name}: {t('bud.old_version')}. <a href="#/budget">{t('nav.back')}</a></Note>}
    {result.missingPrices > 0 && <Note tone="warn">{t('bud.missing', { n: result.missingPrices })}</Note>}
    {error && <p className="error">{error}</p>}
    <nav className="seg" aria-label={t('nav.budget')}>{TABS.map((x) => <a key={x} href={`#/budget/${x}${suffix}`} aria-current={x === tab ? 'page' : undefined} ref={x === tab ? showTab : undefined}>{label(x)}</a>)}</nav>
    {tab === 'summary' ? <Summary budget={budget} lines={lines} result={result} onNew={() => setNaming(true)} /> : tab === 'actual' ? <Actual budget={budget} lines={lines} /> : tab === 'plan' ? <Plan key={budget.id + budget.updated_at} budget={budget} result={result} /> : tab === 'whatif' ? <WhatIfTab budget={budget} lines={lines} base={result} /> : <Lines key={tab} budget={budget} section={tab} lines={lines} />}
    {naming && <VersionForm budget={budget} onClose={() => setNaming(false)} onSave={(name) => c.newBudgetVersion(actor, budget.id, name)} />}
  </Page>
}

function Summary({ budget, lines, result: r, onNew }: { budget: Budget; lines: BudgetLine[]; result: BudgetResult; onNew: () => void }) {
  const { t, data } = useApp()
  const date = useDate()
  const a = budget.assumptions
  const row = (k: string, v: number) => <div key={k}><dt>{k}</dt><dd>{formatInt(v)}</dd></div>
  const s = (['low', 'base', 'high'] as const).map((k) => computeBudget(a, lines, budget.start_date, SCENARIOS[k]))
  const others = data.budgets.filter((b) => b.id !== budget.id)
  return <>
    <Card title={`${budget.name} (TZS)`}><dl className="money-lines">{row(t('bud.capital'), r.capital)}{row(t('bud.contingency', { n: a.contingency_pct }), r.contingency)}{row(t('bud.preop'), r.preOperating)}{row(t('bud.livestock'), r.livestock)}{row(t('bud.working'), r.workingCapital)}{row(t('bud.reserve', { n: a.reserve_months }), r.reserve)}<div className="sum"><dt>{t('bud.total')}</dt><dd>{formatInt(r.totalFunding)}</dd></div></dl></Card>
    <dl className="stats"><Stat label={t('bud.monthly')} value={formatInt(r.monthlyOperating)} /><Stat label={t('bud.first_revenue')} value={date(r.firstRevenueDate)} /><Stat label={t('bud.break_even')} value={r.breakEvenMonth ? t('bud.month_n', { n: r.breakEvenMonth }) : t('bud.not_12')} /><Stat label={t('bud.year_result')} value={formatInt(r.yearOperatingResult)} /></dl>
    <Card title={t('bud.scenarios')}><DataTable label={t('bud.scenarios')} head={[{ title: 'TZS' }, ...(['low', 'base', 'high'] as const).map((k) => ({ title: t(`scn.${k}`), num: true }))]} rows={([['bud.total', 'totalFunding'], ['bud.working', 'workingCapital'], ['bud.year_result', 'yearOperatingResult']] as const).map(([k, f]) => [t(k), ...s.map((x) => formatInt(x[f]))])} /><p className="hint">{t('bud.scenario_note')}</p></Card>
    <Card><MonthBars months={r.months} labels={{ title: t('bud.cashflow'), revenue: t('bud.revenue'), costs: t('bud.costs'), month: (n) => t('bud.month_n', { n }) }} /><details><summary>{t('act.view_all')}</summary><DataTable label={t('bud.cashflow')} head={[{ title: t('bud.month') }, ...(['bud.revenue', 'bud.costs', 'bud.net', 'bud.cumulative'] as const).map((k) => ({ title: t(k), num: true }))]} rows={r.months.map((m, i) => [i + 1, formatInt(m.revenue), formatInt(m.costs), formatInt(m.net), formatInt(m.cumulative)])} /></details></Card>
    <Card title={t('bud.versions')} actions={budget.active && <Button kind="quiet" onClick={onNew}>{t('bud.new_version')}</Button>}><p className="hint">{t('bud.version_note')}</p>{others.length > 0 && <ul className="list">{others.map((b) => <li key={b.id}><a className="item" href={b.active ? '#/budget' : `#/budget/summary/${b.id}`}><span>{b.name}</span><span className="end">›</span></a></li>)}</ul>}</Card>
  </>
}
/** The plan beside the money that really moved. */
function Actual({ budget, lines }: { budget: Budget; lines: BudgetLine[] }) {
  const { t, data, today } = useApp()
  const date = useDate()
  const c = compareBudget(budget, lines, data, today)
  const signed = (n: number) => `${n > 0 ? '+' : ''}${formatInt(n)}`
  const row = (label: string, plan: number, actual: number) => [label, formatInt(plan), <>{formatInt(actual)}<br /><span className="hint">{signed(actual - plan)}</span></>]
  const head = [{ title: 'TZS' }, { title: t('fc.plan'), num: true }, { title: t('fc.actual_diff'), num: true }]
  if (budget.start_date > today) return <Card><Empty>{t('fc.not_started', { date: date(budget.start_date) })}</Empty></Card>
  const past = c.months.filter((m) => m.state !== 'ahead')
  return <>
    {c.empty.length > 0 && <Note tone="warn">{t('fc.empty', { months: c.empty.join(', ') })}</Note>}
    <Card title={t('fc.finished', { n: c.done?.months ?? 0 })}>{!c.done ? <Empty>{t('fc.first_month', { date: date(c.months[0]!.to) })}</Empty> : <div className="tight"><DataTable label={t('fc.finished', { n: c.done.months })} head={head} rows={[row(t('fc.in'), c.done.plan.in, c.done.actual.in), ...KINDS.map((k) => row(t(`fc.${k}`), c.done!.plan[k], c.done!.actual[k])), row(t('fc.net'), c.done.plan.net, c.done.actual.net)]} /></div>}</Card>
    <Card title={t('fc.start_up')}><div className="tight"><DataTable label={t('fc.start_up')} head={head} rows={[row(t('fc.start_up_paid'), c.startUp.plan, c.startUp.actual)]} /></div><p className="hint">{t('fc.start_up_note')}</p></Card>
    <Card><CashLines months={c.months} labels={{ title: t('fc.total'), plan: t('fc.plan'), actual: t('fc.actual'), month: (n) => t('bud.month_n', { n }) }} />
      <details><summary>{t('act.view_all')}</summary><div className="tight"><DataTable label={t('fc.by_month')} head={[{ title: t('bud.month') }, { title: t('fc.net_plan'), num: true }, { title: t('fc.net_actual'), num: true }]} rows={past.map((m) => [<>{t('bud.month_n', { n: m.n })}<br /><span className="hint">{date(m.from)} – {date(m.to)}{m.state === 'now' && ` · ${t('fc.unfinished')}`}</span></>, formatInt(m.plan.net), formatInt(m.actual.net)])} /></div></details>
      {c.done && <p>{t('fc.year_end', { expected: formatInt(c.yearEnd.expected), plan: formatInt(c.yearEnd.plan) })}</p>}</Card>
    <Note>{t('fc.note')}</Note><p><a href="#/reports/forecast">{t('rep.forecast')}</a></p>
  </>
}
function VersionForm({ budget, onClose, onSave }: { budget: Budget; onClose: () => void; onSave: (name: string) => Promise<unknown> }) {
  const { t } = useApp()
  const { busy, error, run } = useAction(t)
  const [name, setName] = useState(`${budget.name} 2`)
  return <Sheet title={t('bud.new_version')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => onSave(read.text(name, t('f.name')))).then((ok) => ok && onClose()) }}><Note>{t('bud.version_note')}</Note><TextField label={t('f.name')} value={name} onChange={setName} /><FormFoot onCancel={onClose} busy={busy} error={error} /></form></Sheet>
}

function Lines({ budget, section, lines }: { budget: Budget; section: (typeof SECTIONS)[number]; lines: BudgetLine[] }) {
  const { t } = useApp()
  const [open, setOpen] = useState<BudgetLine | 'new' | null>(null)
  const mine = lines.filter((l) => l.section === section).sort((a, b) => a.sort - b.sort)
  return <>{section === 'compliance' && <Note>{t('bud.permits_note')}</Note>}
    <Card title={t(`sec.${section}`)} actions={budget.active && <Button kind="quiet" onClick={() => setOpen('new')}>+ {t('bud.add_line')}</Button>}><ul className="list">{mine.map((l) => <li key={l.id}><button className={`item${l.production_group ? ` g-${l.production_group}` : ''}`} disabled={!budget.active} onClick={() => setOpen(l)}><span><strong>{l.production_group && <i className="dot" />}{lineLabel(l, t)}{l.production_group && `, ${t(`grp.${l.production_group}`)}`}</strong><br /><span className="hint">{formatQty(l.quantity_milli)} {l.unit}{l.confidence !== 'missing' && ` × ${formatInt(l.unit_price_tzs)}`}{l.cost_type === 'monthly' && ` · ${t('ct.monthly')}`}</span></span><span className="end">{l.confidence === 'missing' ? '–' : formatInt(priceOf(l.quantity_milli, l.unit_price_tzs))}<br /><Badge tone={tone[l.confidence]}>{t(`conf.${l.confidence}`)}</Badge></span></button></li>)}</ul>
      <dl className="money-lines"><div className="sum"><dt>{t('bud.section_total')}</dt><dd>{formatInt(mine.filter((l) => l.confidence !== 'missing').reduce((a, l) => a + priceOf(l.quantity_milli, l.unit_price_tzs), 0))}</dd></div></dl></Card>
    {open && <LineForm budget={budget} section={section} line={open === 'new' ? null : open} sort={Math.max(0, ...lines.map((l) => l.sort)) + 1} onClose={() => setOpen(null)} />}</>
}
function LineForm({ budget, section, line, sort, onClose }: { budget: Budget; section: (typeof SECTIONS)[number]; line: BudgetLine | null; sort: number; onClose: () => void }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ label: line ? lineLabel(line, t) : '', type: line?.cost_type ?? ('capital' as const), qty: line ? String(fromMilli(line.quantity_milli)) : '1', unit: line?.unit ?? 'lot', price: line && line.confidence !== 'missing' ? String(line.unit_price_tzs) : '', confidence: line?.confidence ?? ('user_entered' as const), source: line?.source ?? '', quoted: line?.quote_date ?? '', notes: line?.notes ?? '' })
  const save = (active: boolean) => run(async () => {
    const label = read.text(f.label, t('f.name'))
    const same = line && label === lineLabel(line, t)
    const blank = f.confidence === 'missing' || !f.price.trim()
    await c.saveBudgetLine(actor, line?.id ?? null, { budget_id: budget.id, section, label_key: line?.label_key ?? null, label: same ? line.label : label, production_group: line?.production_group ?? null, cost_type: f.type, quantity_milli: read.milli(f.qty, t('f.quantity')), unit: f.unit, unit_price_tzs: blank ? 0 : read.int(f.price, t('f.price')), confidence: blank ? 'missing' : f.confidence, source: f.source, quote_date: f.quoted || null, notes: f.notes, sort: line?.sort ?? sort, active })
  }).then((ok) => ok && onClose())
  return <Sheet title={t('bud.line')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void save(true) }}>
    <TextField label={t('f.name')} value={f.label} onChange={set('label')} />
    <div className="two"><NumField decimal label={t('f.quantity')} value={f.qty} onChange={set('qty')} /><TextField label={t('f.unit')} value={f.unit} onChange={set('unit')} /></div>
    <NumField label={t('f.price')} value={f.price} onChange={(v) => { set('price')(v); if (f.confidence === 'missing' && v) set('confidence')('user_entered') }} />
    <Select label={t('bud.confidence')} value={f.confidence} onChange={set('confidence')} options={opt(CONFIDENCE, (x) => t(`conf.${x}`))} />
    <div className="two"><TextField optional={f.confidence !== 'verified_quote'} label={t('bud.source')} value={f.source} onChange={set('source')} /><TextField type="date" max={today} optional={f.confidence !== 'verified_quote'} label={t('bud.quote_date')} value={f.quoted} onChange={set('quoted')} /></div>
    <Select label={t('bud.cost_type')} value={f.type} onChange={set('type')} options={opt(COST_TYPES, (x) => t(`ct.${x}`))} />
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />
    {line && <div><Button kind="quiet" onClick={() => void save(false)}>{t('act.remove')}</Button></div>}
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

function Plan({ budget, result }: { budget: Budget; result: BudgetResult }) {
  const { t, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const [open, setOpen] = useState<Group | null>(null)
  const a = budget.assumptions
  const { f, set } = useForm({ start: budget.start_date, bag: String(a.bag_kg), contingency: String(a.contingency_pct), reserve: String(a.reserve_months) })
  return <><Note tone="warn">{t('bud.assumptions_note')}</Note>
    {GROUPS.map((g) => {
      const p = a.groups[g], r = result.groups[g]
      return <Card key={g} title={t(`grp.${g}`)} actions={budget.active && <Button kind="quiet" onClick={() => setOpen(g)}>{t('act.edit')}</Button>}>
        <p className={`g-${g}`}><i className="dot" />{t('pl.order', { n: formatInt(r.order) })} · {t('pl.area', { n: formatInt(r.area) })} · <Badge tone={tone[p.confidence]}>{t(`conf.${p.confidence}`)}</Badge></p>
        {p.birds > 0 && <DataTable label={`${t('pl.phases')}, ${t(`grp.${g}`)}`} head={[{ title: t('pl.phase') }, { title: 'kg', num: true }, { title: t('unit.bag'), num: true }, { title: 'TZS', num: true }]} rows={r.phases.map((x, i) => [x.name, formatInt(x.kg), formatInt(x.bags), p.feed_phases[i]!.price_per_kg_tzs ? formatInt(x.cost) : '–'])} foot={[t('pl.feed_12'), formatInt(r.feedKg), '', formatInt(r.feedCost)]} />}
        {r.hasFeedGap && <Note tone="warn">{t('pl.gap')}</Note>}
      </Card>
    })}
    {budget.active && <Card title={t('pl.general')}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.saveBudget(actor, budget.id, { start_date: read.date(f.start, t('farm.start')), assumptions: { ...a, bag_kg: read.number(f.bag, t('pl.bag_kg')), contingency_pct: read.number(f.contingency, t('pl.contingency')), reserve_months: read.int(f.reserve, t('pl.reserve')) } })) }}><div className="two"><TextField type="date" label={t('farm.start')} value={f.start || today} onChange={set('start')} /><NumField decimal label={t('pl.bag_kg')} value={f.bag} onChange={set('bag')} /><NumField decimal label={t('pl.contingency')} value={f.contingency} onChange={set('contingency')} /><NumField label={t('pl.reserve')} value={f.reserve} onChange={set('reserve')} /></div>{error && <p className="error">{error}</p>}<div className="foot"><Button type="submit" kind="primary" disabled={busy}>{t('act.save')}</Button></div></form></Card>}
    {open && <PlanForm group={open} plan={a.groups[open]} onClose={() => setOpen(null)} onSave={(p) => c.saveBudget(actor, budget.id, { assumptions: { ...a, groups: { ...a.groups, [open]: p } } })} />}</>
}
const NUMBERS = { birds: 'pl.birds', extra_pct: 'pl.extra', chick_price_tzs: 'pl.chick_price', space_m2_per_bird: 'pl.space', mortality_pct: 'pl.mortality', mortality_days: 'pl.mortality_days', feed_wastage_pct: 'pl.wastage', meat_share_pct: 'pl.meat', sale_age_days: 'pl.sale_age', bird_price_tzs: 'pl.bird_price', hen_share_pct: 'pl.hens', lay_start_day: 'pl.lay_start', lay_rate_pct: 'pl.lay_rate', egg_price_tzs: 'pl.egg_price', downtime_days: 'pl.downtime' } as const
type NumKey = keyof typeof NUMBERS
const WHOLE = new Set<NumKey>(['birds', 'chick_price_tzs', 'mortality_days', 'sale_age_days', 'bird_price_tzs', 'lay_start_day', 'egg_price_tzs', 'downtime_days'])
function PlanForm({ group, plan, onClose, onSave }: { group: Group; plan: GroupPlan; onClose: () => void; onSave: (p: GroupPlan) => Promise<unknown> }) {
  const { t } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm(() => ({ n: Object.fromEntries(Object.keys(NUMBERS).map((k) => [k, String(plan[k as NumKey])])) as Record<NumKey, string>, repeat: plan.repeat_cycles, confidence: plan.confidence, source: plan.source, phases: plan.feed_phases.map((p) => ({ name: p.name, from: String(p.from_day), to: String(p.to_day), g: String(p.g_per_bird_day), price: String(p.price_per_kg_tzs) })) }))
  const num = (k: NumKey, hint?: string) => <NumField key={k} decimal={!WHOLE.has(k)} label={t(NUMBERS[k])} hint={hint} value={f.n[k]} onChange={(v) => set('n')({ ...f.n, [k]: v })} />
  const phase = (i: number, patch: object) => set('phases')(f.phases.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  return <Sheet title={t(`grp.${group}`)} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => {
    const numbers = Object.fromEntries((Object.keys(NUMBERS) as NumKey[]).map((k) => [k, (WHOLE.has(k) ? read.int : read.number)(f.n[k], t(NUMBERS[k]))])) as Record<NumKey, number>
    return onSave({ ...plan, ...numbers, repeat_cycles: f.repeat, confidence: f.confidence, source: f.source, feed_phases: f.phases.map((p) => ({ name: read.text(p.name, t('pl.phase')), from_day: read.int(p.from, t('pl.from_day')), to_day: read.int(p.to, t('pl.to_day')), g_per_bird_day: read.number(p.g, t('pl.grams')), price_per_kg_tzs: read.int(p.price, t('pl.kg_price'), 0) })) })
  }).then((ok) => ok && onClose()) }}>
    <div className="two">{num('birds')}{num('extra_pct', t('pl.extra_help'))}{num('chick_price_tzs')}{num('space_m2_per_bird')}{num('mortality_pct')}{num('mortality_days')}</div>
    <h3>{t('pl.phases')}</h3>{num('feed_wastage_pct')}
    {f.phases.map((p, i) => <fieldset key={i} className="card"><TextField label={t('pl.phase')} value={p.name} onChange={(v) => phase(i, { name: v })} /><div className="two"><NumField label={t('pl.from_day')} value={p.from} onChange={(v) => phase(i, { from: v })} /><NumField label={t('pl.to_day')} value={p.to} onChange={(v) => phase(i, { to: v })} /><NumField decimal label={t('pl.grams')} value={p.g} onChange={(v) => phase(i, { g: v })} /><NumField label={t('pl.kg_price')} value={p.price} onChange={(v) => phase(i, { price: v })} /></div><div><Button kind="quiet" onClick={() => set('phases')(f.phases.filter((_, j) => j !== i))}>{t('act.remove')}</Button></div></fieldset>)}
    <div><Button onClick={() => set('phases')([...f.phases, { name: '', from: '', to: '', g: '', price: '' }])}>+ {t('pl.phase')}</Button></div>
    <h3>{t('bud.revenue')}</h3><div className="two">{num('meat_share_pct')}{num('sale_age_days')}{num('bird_price_tzs')}</div>
    {Number(f.n.meat_share_pct) < 100 ? <div className="two">{num('hen_share_pct')}{num('lay_start_day')}{num('lay_rate_pct')}{num('egg_price_tzs')}</div> : <><Check label={t('pl.repeat')} value={f.repeat} onChange={set('repeat')} />{f.repeat && num('downtime_days')}</>}
    <Select label={t('pl.confidence')} value={f.confidence} onChange={set('confidence')} options={opt(CONFIDENCE.filter((x) => x !== 'missing'), (x) => t(`conf.${x}`))} /><TextField optional label={t('bud.source')} value={f.source} onChange={set('source')} />
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}

function WhatIfTab({ budget, lines, base }: { budget: Budget; lines: BudgetLine[]; base: BudgetResult }) {
  const { t } = useApp()
  const { f, set, setAll } = useForm(NO_CHANGE)
  const r = computeBudget(budget.assumptions, lines, budget.start_date, f)
  const diff = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatInt(Math.abs(n))}`
  const row = (label: string, k: 'totalFunding' | 'workingCapital' | 'monthlyOperating' | 'yearOperatingResult') => [label, formatInt(base[k]), formatInt(r[k]), diff(r[k] - base[k])]
  return <><Card title={t('bud.whatif')} actions={<Button kind="quiet" onClick={() => setAll(NO_CHANGE)}>{t('bud.reset')}</Button>}><p className="hint">{t('bud.whatif_note')}</p><div className="two">{WHAT_IF_KEYS.map((k) => <label key={k} className="field"><span className="diff"><strong>{t(`wi.${k}`)}</strong><span>{f[k] > 0 ? '+' : ''}{f[k]}%</span></span><input type="range" min={-50} max={100} step={5} value={f[k]} aria-valuetext={`${f[k]}%`} onChange={(e) => set(k)(Number(e.target.value))} /></label>)}</div></Card>
    <Card><DataTable label={t('bud.whatif')} head={[{ title: 'TZS' }, { title: t('bud.before'), num: true }, { title: t('bud.after'), num: true }, { title: t('bud.change'), num: true }]} rows={[row(t('bud.total'), 'totalFunding'), row(t('bud.working'), 'workingCapital'), row(t('bud.monthly'), 'monthlyOperating'), row(t('bud.year_result'), 'yearOperatingResult')]} /></Card></>
}
