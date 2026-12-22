import { useState } from 'react'
import { read, useAction, useApp, useForm } from '../app-context'
import { Badge, Button, Card, Choice, CorrectSheet, Empty, ErrorLine, FormFoot, Note, NumField, opt, Page, Select, Sheet, TextField, useDate } from '../kit'
import { PriceLine } from '../charts'
import * as c from '../../data/commands'
import { newId } from '../../data/db'
import { isOld, MIN_TREND_DAYS, OLD_PRICE_DAYS, priceSeries, priceTrend, WINDOWS, type PriceSeries } from '../../domain/market'
import { PRICE_LEVELS, PRICE_PRODUCTS, PRICE_SOURCES, PRICE_UNITS, type PriceObservation } from '../../domain/schemas'
import { formatTzs } from '../../domain/units'

const UNIT = { live_bird: 'bird', dressed_bird: 'kg', eggs: 'tray', spent_hen: 'bird', chick: 'bird', feed: 'bag', manure: 'bag', other: 'piece' } as const
const useName = () => { const { t } = useApp(); return (p: PriceObservation) => [t(`mk.p.${p.product}`), p.detail].filter(Boolean).join(', ') }

function Verdict({ p }: { p: PriceObservation }) {
  const { t, today } = useApp()
  const date = useDate()
  return <>{isOld(p, today) && <Badge tone="warn">{t('mk.old')}</Badge>} {p.status === 'checked' ? <Badge tone="good">{t('mk.checked', { date: date(p.checked_on) })}</Badge> : <Badge>{t('mk.reported')}</Badge>}</>
}
export function Market() {
  const { t, data } = useApp()
  const date = useDate(), name = useName()
  const [open, setOpen] = useState(false)
  const [product, setProduct] = useState<PriceObservation['product'] | ''>('')
  const all = priceSeries(data.prices), shown = all.filter((s) => !product || s.latest.product === product)
  const kinds = PRICE_PRODUCTS.filter((p) => all.some((s) => s.latest.product === p))
  return <Page title={t('nav.market')} actions={<Button kind="primary" onClick={() => setOpen(true)}>{t('mk.record')}</Button>}>
    <Note>{t('mk.not_official')}</Note>
    <Card>{kinds.length > 1 && <Select label={t('mk.product')} value={product} onChange={setProduct} options={[['', t('mk.all')], ...kinds.map((p) => [p, t(`mk.p.${p}`)] as const)]} />}
      {all.length === 0 ? <Empty>{t('mk.none')}</Empty> : <ul className="list">{shown.map(({ key, latest: p }) => <li key={key}><a className="item" href={`#/market/${p.id}`}><span><strong>{name(p)}</strong><br />{t('mk.per', { price: formatTzs(p.price_tzs), unit: t(`mk.u.${p.unit}`) })}<br /><span className="hint">{date(p.observed_on)} · {p.market} · {t(`mk.l.${p.level}`)}</span><br /><Verdict p={p} /></span><span className="end">›</span></a></li>)}</ul>}
      {all.length > 0 && <p className="hint">{t('mk.old_note', { n: OLD_PRICE_DAYS })} <a href="#/reports/market">{t('nav.reports')}</a></p>}</Card>
    {open && <PriceForm onClose={() => setOpen(false)} />}
  </Page>
}
export function PricePage({ id }: { id: string }) {
  const { t, data, actor, today, role } = useApp()
  const { busy, error, run, setError } = useAction(t)
  const date = useDate(), name = useName()
  const [open, setOpen] = useState<PriceObservation | 'new' | null>(null)
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const here = data.prices.find((p) => p.id === id)
  // A cancelled price keeps the page of what it was about.
  const series: PriceSeries | undefined = here && priceSeries(here.status === 'void' ? [...data.prices, { ...here, status: 'reported' }] : data.prices).find((s) => s.rows.some((r) => r.id === id))
  if (!series) return <Page title={t('nav.market')} back="/market"><Empty>{t('err.not_found')}</Empty></Page>
  const rows = series.rows.filter((r) => data.prices.some((p) => p.id === r.id && p.status !== 'void'))
  const p = rows[0], trend = priceTrend(rows, Number(days), today), about = series.latest
  return <Page title={name(about)} back="/market" actions={<Button kind="primary" onClick={() => setOpen('new')}>{t('mk.record')}</Button>}>
    <Card><p>{about.market} · {t(`mk.l.${about.level}`)}</p>{p ? <><p className="big">{t('mk.per', { price: formatTzs(p.price_tzs), unit: t(`mk.u.${p.unit}`) })}</p><p><strong>{t('mk.seen_on', { date: date(p.observed_on) })}</strong> <Verdict p={p} /></p></> : <Empty>{t('mk.all_cancelled')}</Empty>}<p className="hint">{t('mk.not_official')}</p></Card>
    {p && <Card title={t('mk.trend')}>
      <Choice label={t('mk.window')} value={days} onChange={setDays} options={WINDOWS.map((n) => [String(n) as '7', t('home.days_n', { n })] as const)} />
      {trend.ok ? <><PriceLine points={trend.points} label={t('mk.line', { unit: t(`mk.u.${p.unit}`) })} />
        <p>{trend.change === 0 ? t('mk.same') : t(trend.change > 0 ? 'mk.up' : 'mk.down', { amount: formatTzs(Math.abs(trend.change)), pct: Math.abs(trend.percent).toFixed(0), from: date(trend.points[0]!.date) })}</p>
        <p className="hint">{t('mk.trend_note', { n: trend.count })}</p></> : <Note>{t('mk.too_few', { n: trend.days, min: MIN_TREND_DAYS })}</Note>}</Card>}
    {rows.length > 0 && <Card title={t('mk.observations')}><ErrorLine text={open ? null : error} /><ul className="list">{rows.slice(0, 100).map((r) => <li key={r.id}><div className="item"><span><strong>{date(r.observed_on)}: {formatTzs(r.price_tzs)}</strong><br /><span className="hint">{[t(`mk.s.${r.source_kind}`), r.source, t(`mk.c.${r.confidence}`), r.notes].filter(Boolean).join(' · ')}</span>{r.status === 'checked' && <><br /><Badge tone="good">{t('mk.checked', { date: date(r.checked_on) })}</Badge></>}</span>
      <span className="end">{r.status === 'reported' && role === 'owner' && <Button kind="quiet" disabled={busy} label={`${t('mk.check')}: ${date(r.observed_on)}`} onClick={() => void run(() => c.checkPrice(actor, r.id))}>{t('mk.check')}</Button>}<Button kind="quiet" label={`${t('act.remove')}: ${date(r.observed_on)}`} onClick={() => setOpen(r)}>{t('act.remove')}</Button></span></div></li>)}</ul>
      <p className="hint">{t('mk.check_note')}</p></Card>}
    {open === 'new' && <PriceForm like={about} onClose={() => setOpen(null)} />}
    {open && typeof open === 'object' && <CorrectSheet title={t('act.remove')} note={t('mk.remove_note')} label={t('act.remove')} busy={busy} error={error} onClose={() => { setOpen(null); setError(null) }} onSave={(reason) => run(() => c.voidPrice(actor, open.id, reason)).then((ok) => { if (ok) setOpen(null) })} />}
  </Page>
}

const OTHER = '+'
function PriceForm({ like, onClose }: { like?: PriceObservation; onClose: () => void }) {
  const { t, data, actor, today, notify } = useApp()
  const { busy, error, run } = useAction(t)
  const [id] = useState(newId)
  // Two known market names to start with, then every place this farm has used.
  const markets = [...new Set([...data.prices.map((p) => p.market), 'Darajani', 'Mwanakwerekwe'])]
  const { f, set, setAll } = useForm({ date: today, product: like?.product ?? ('eggs' as PriceObservation['product']), detail: like?.detail ?? '', unit: like?.unit ?? ('tray' as PriceObservation['unit']), price: '', level: like?.level ?? ('retail' as PriceObservation['level']),
    market: like?.market ?? '', other: '', kind: 'seen' as PriceObservation['source_kind'], source: '', confidence: 'sure' as PriceObservation['confidence'], notes: '' })
  return <Sheet title={t('mk.record')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    await c.recordPrice(actor, id, { observed_on: read.date(f.date, t('f.date')), product: f.product, detail: f.product === 'other' ? read.text(f.detail, t('mk.detail')) : f.detail, unit: f.unit, price_tzs: read.int(f.price, t('mk.price')), level: f.level, market: read.text(f.market === OTHER ? f.other : f.market, t('mk.market')), source_kind: f.kind, source: f.kind === 'seen' ? '' : read.text(f.source, t('mk.who')), confidence: f.confidence, notes: f.notes })
    notify(t('act.saved'))
  }).then((ok) => ok && onClose()) }}>
    <Select label={t('mk.product')} value={f.product} onChange={(product) => setAll((old) => ({ ...old, product, unit: UNIT[product] }))} options={opt(PRICE_PRODUCTS, (p) => t(`mk.p.${p}`))} />
    <TextField optional={f.product !== 'other'} label={t('mk.detail')} hint={t('mk.detail_help')} value={f.detail} onChange={set('detail')} />
    <div className="two"><NumField label={t('mk.price')} value={f.price} onChange={set('price')} /><Select label={t('mk.for_one')} value={f.unit} onChange={set('unit')} options={opt(PRICE_UNITS, (u) => t(`mk.u.${u}`))} /></div>
    <Select label={t('mk.market')} value={f.market} onChange={set('market')} options={[['', t('site.choose')], ...markets.map((m) => [m, m] as const), [OTHER, t('mk.other_place')]]} />
    {f.market === OTHER && <TextField label={t('mk.place_name')} value={f.other} onChange={set('other')} />}
    <Select label={t('mk.level')} value={f.level} onChange={set('level')} options={opt(PRICE_LEVELS, (l) => t(`mk.l.${l}`))} />
    <TextField type="date" max={today} label={t('mk.date')} value={f.date} onChange={set('date')} />
    <Select label={t('mk.source')} value={f.kind} onChange={set('kind')} options={opt(PRICE_SOURCES, (s) => t(`mk.s.${s}`))} />
    {f.kind !== 'seen' && <TextField label={t('mk.who')} value={f.source} onChange={set('source')} />}
    <Choice label={t('mk.confidence')} value={f.confidence} onChange={set('confidence')} options={opt(['sure', 'unsure'] as const, (x) => t(`mk.c.${x}`))} />
    <TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
