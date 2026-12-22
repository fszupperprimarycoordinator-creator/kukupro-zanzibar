import { useEffect, useMemo, useState } from 'react'
import { go, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Choice, Empty, LinkButton, Note, NumField, Page, Select, TextField, useDate } from '../kit'
import { SiteMap } from '../farm/SiteMap'
import { View3D } from '../farm/View3D'
import { MAX_DRAWN, type SiteItem, type SiteModel } from '../farm/model'
import * as c from '../../data/commands'
import { newId } from '../../data/db'
import { attentionItems, type Attention } from '../../domain/attention'
import { addDays, daysBetween } from '../../domain/dates'
import { alertsAt, currentLayout, firstDay, houseFacts, houseSize, MAX_OBJECTS, notPlaced, SIZES, starterLayout, stateOf, tidy, type FlockFacts, type Plan } from '../../domain/layout'
import { SITE_KINDS, type SiteObject, type SiteObjectKind } from '../../domain/schemas'
import { formatInt, parseNumber } from '../../domain/units'

const COLOR: Record<SiteObjectKind, string> = { house: '#8b8f87', gate: '#0b4a5c', feed_store: '#c89a5e', egg_point: '#e8b48f', water_tank: '#7f9aa6', utility: '#b5bcc0', isolation: '#c98d86', footbath: '#8fc6cd', waste: '#8c745a', path: '#e6d7ad', tree: '#6d9a55' }
const GROUP = { chotara: '#2f6fb0', kienyeji: '#3b7d3a', broiler: '#d9731a', layers: '#e2b11b' } as const
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The saved plan, or an example one when nobody has arranged the site yet. */
function usePlan(): { plan: Plan; saved: boolean } {
  const { data } = useApp()
  const saved = currentLayout(data.layouts)
  const [example] = useState(() => starterLayout(data.houses, data.farm.area_m2, newId))
  return { plan: saved ?? example, saved: !!saved }
}
function useModel(plan: Plan, on: string): SiteModel {
  const { t, data: d, today } = useApp()
  const stock = useCan()('stock.read')
  return useMemo(() => {
    // Warnings are worked out from today's records, so a day in the past shows none.
    const alerts: Attention[] = on === today ? attentionItems({ ...d, items: stock ? d.items : [] }, today) : []
    const items = plan.objects.flatMap((o): SiteItem[] => {
      const house = d.houses.find((h) => h.id === o.house_id)
      if (house && !house.active) return []
      const mine = alertsAt(o, alerts, d.batches, d.tasks), flocks = house ? houseFacts(house.id, d, on, today) : []
      const birds = flocks.reduce((n, f) => n + f.birds, 0), deaths = flocks.reduce((n, f) => n + (f.deaths ?? 0), 0)
      return [{
        id: o.id, kind: o.kind, houseId: o.house_id, group: house?.production_group ?? null,
        title: o.kind === 'house' ? house?.name ?? t('site.other_house') : o.name || t(`ob.${o.kind}`),
        short: !house ? [] : flocks.length === 0 ? [t('home.empty_house')] : [t('site.birds', { n: formatInt(birds) }), ...(deaths > 0 ? [t(on === today ? 'home.deaths_n' : 'site.deaths_day', { n: formatInt(deaths) })] : [])],
        color: house ? GROUP[house.production_group] : COLOR[o.kind], state: (o.kind !== 'house' && o.kind !== 'feed_store') || (o.kind === 'house' && !house) ? 'none' : on !== today || (house && flocks.length === 0 && mine.length === 0) ? 'none' : stateOf(mine),
        birds, nests: !!house && house.production_group !== 'broiler', x: o.x_cm, y: o.y_cm, width: o.width_cm, depth: o.depth_cm, turn: o.turn_deg, flocks, alerts: mine,
      }]
    })
    return { width: plan.width_cm, depth: plan.depth_cm, items }
  }, [plan, d, on, today, t, stock])
}

const remembered = () => { try { return localStorage.getItem('farm-view') } catch { return null } }
/** Weak phones and data saving start with the map; 3D is one tap away. */
const lightStart = () => { const n = navigator as { deviceMemory?: number; connection?: { saveData?: boolean } }; return (n.deviceMemory ?? 8) <= 2 || !!n.connection?.saveData }

export function Farm() {
  const { t, data, today } = useApp()
  const can = useCan()
  const { plan, saved } = usePlan()
  const [view, setView] = useState<'3d' | 'map'>(() => { const v = remembered(); return v === '3d' || v === 'map' ? v : lightStart() ? 'map' : '3d' })
  const [failed, setFailed] = useState<'offline' | 'unsupported' | null>(null)
  const [on, setOn] = useState(today)
  const [selected, setSelected] = useState<string | null>(null)
  const [inside, setInside] = useState(false)
  const [walk, setWalk] = useState<'off' | 'on' | 'paused'>('off')
  const model = useModel(plan, on)
  const item = model.items.find((i) => i.id === selected)
  const houses = model.items.filter((i) => i.kind === 'house' && i.houseId && data.houses.some((h) => h.id === i.houseId)).sort((a, b) => a.title.localeCompare(b.title))
  const warned = model.items.filter((i) => i.state === 'urgent' || i.state === 'attention').sort((a, b) => Number(b.state === 'urgent') - Number(a.state === 'urgent'))
  const show3d = view === '3d' && !failed
  const pick = (id: string | null) => { setSelected(id); setInside(false) }
  const choose = (v: '3d' | 'map') => { setView(v); setFailed(null); setWalk('off'); try { localStorage.setItem('farm-view', v) } catch { /* only for this visit then */ } }
  // The buttons under the picture point the camera, so the picture must be in sight.
  const see = () => document.querySelector('.stage, .site')?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
  const step = (list: SiteItem[]) => pick(list[(list.findIndex((i) => i.id === selected) + 1) % list.length]?.id ?? null)

  // The walk stops at each house, and ends after the last one. It waits while the page is hidden, then goes on.
  useEffect(() => {
    if (walk !== 'on') return
    const id = setInterval(() => { if (document.hidden) return; const n = houses.findIndex((h) => h.id === selected); if (n === houses.length - 1) { setWalk('off'); pick(null) } else step(houses) }, 5000)
    return () => clearInterval(id)
  })
  const startWalk = () => { see(); pick(houses[0]!.id); setWalk(calm() ? 'paused' : 'on') }
  const byHand = (id: string) => { setWalk((w) => (w === 'on' ? 'paused' : w)); pick(id) }

  return <Page title={t('nav.farm')} actions={can('flock.manage') && <LinkButton to="/farm/edit">{t('site.arrange')}</LinkButton>}>
    {!saved && <Note>{t('site.example')}</Note>}
    <Card>
      <Choice label={t('site.view')} value={show3d ? '3d' : 'map'} onChange={choose} options={[['3d', t('site.3d')], ['map', t('site.map')]]} />
      {failed && <Note tone="warn">{t(`site.fail.${failed}`)}</Note>}
      {show3d ? <View3D model={model} selected={selected} inside={inside} onSelect={byHand} onFail={setFailed} /> : <SiteMap model={model} selected={selected} onSelect={byHand} label={t('site.map')} />}
      <div className="row">
        {warned.length > 0 && <Button onClick={() => { setWalk('off'); step(warned); see() }}>⚠ {t('site.next_warning', { n: warned.length })}</Button>}
        {show3d && houses.length > 1 && (walk === 'off' ? <Button onClick={startWalk}>{t('site.walk')}</Button> : <>
          <Button onClick={() => setWalk(walk === 'on' ? 'paused' : 'on')}>{t(walk === 'on' ? 'site.pause' : 'site.go_on')}</Button><Button onClick={() => step(houses)}>{t('site.next_house')}</Button><Button onClick={() => { setWalk('off'); pick(null) }}>{t('site.stop')}</Button></>)}
        {selected && walk === 'off' && <Button onClick={() => pick(null)}>{t('site.whole')}</Button>}
      </div>
      <p className="hint legend3d"><i className="urgent" />{t('sev.urgent')}<i className="attention" />{t('sev.attention')}<i className="ok" />{t('site.no_warning')}<i className="none" />{t('site.no_info')}</p>
      {show3d && <Saved3D />}
    </Card>
    {item && <Details item={item} on={on} inside={show3d && inside} onInside={show3d && item.kind === 'house' && item.flocks.length > 0 ? () => { setWalk((w) => (w === 'on' ? 'paused' : w)); setInside(!inside) } : undefined} />}
    <Timeline on={on} onChange={(d) => { setOn(d); setWalk('off') }} />
    <Card title={t('site.list')}><ul className="list">{[...houses, ...model.items.filter((i) => !houses.includes(i) && i.kind !== 'path' && i.kind !== 'tree')].map((i) => <li key={i.id}><button className="item" aria-pressed={i.id === selected} onClick={() => { byHand(i.id); see() }}>
      <span className={i.group ? `g-${i.group}` : ''}><strong>{i.group && <i className="dot" />}{i.title}</strong>{i.short.length > 0 && <><br /><span className="hint">{i.short.join(' · ')}</span></>}</span><span className="end"><StateBadge item={i} /></span></button></li>)}</ul>
      {notPlaced(plan, data.houses).map((h) => <p key={h.id} className="hint">{t('site.missing', { name: h.name })}</p>)}</Card>
  </Page>
}
function StateBadge({ item }: { item: SiteItem }) {
  const { t } = useApp()
  return item.state === 'urgent' ? <Badge tone="bad">{t('sev.urgent')}</Badge> : item.state === 'attention' ? <Badge tone="warn">{t('sev.attention')}</Badge> : null
}
/** Whether 3D will also open without internet. */
function Saved3D() {
  const { t } = useApp()
  const [saved, setSaved] = useState<boolean | null>(null)
  useEffect(() => {
    if (!('caches' in window)) return
    void (async () => { for (const name of await caches.keys()) if ((await (await caches.open(name)).keys()).some((r) => /\/scene-[^/]*\.js/.test(r.url))) return true; return false })().then(setSaved, () => setSaved(null))
  }, [])
  return saved === null ? null : <p className="hint">{t(saved ? 'site.saved' : 'site.not_saved')}</p>
}

function Details({ item, on, inside, onInside }: { item: SiteItem; on: string; inside: boolean; onInside?: () => void }) {
  const { t, data, today } = useApp()
  const can = useCan()
  const house = data.houses.find((h) => h.id === item.houseId)
  const link = item.kind === 'feed_store' && can('stock.read') ? ['/stock', t('nav.stock')] : item.kind === 'egg_point' ? ['/reports/eggs', t('rep.eggs')] : item.kind === 'isolation' ? ['/health', t('nav.health')] : null
  const live = item.birds, area = house?.floor_area_m2
  return <Card title={item.title} actions={<StateBadge item={item} />}>
    {item.kind === 'house' && !house && <p>{t('site.other_house_note')}</p>}
    {house && item.flocks.length === 0 && <Empty>{t('home.empty_house')}</Empty>}
    {item.flocks.map((f) => <Flock key={f.batch.id} f={f} on={on} />)}
    {item.alerts.length > 0 && <ul className="list">{item.alerts.map((a) => <AlertLine key={a.id} a={a} />)}</ul>}
    {inside && live > 0 && <Note>{t('site.inside_note')} {live > MAX_DRAWN && t('site.sample', { n: formatInt(Math.round(live / MAX_DRAWN)) })} {area ? t('site.density', { n: (live / area).toFixed(1) }) : t('site.no_area')}</Note>}
    <div className="row">{onInside && <Button onClick={onInside}>{t(inside ? 'site.outside' : 'site.inside')}</Button>}
      {on === today && item.flocks.map((f) => can('log.write') && <LinkButton key={f.batch.id} to={`/log/${f.batch.id}`} kind="primary">{t('home.log_now')}{item.flocks.length > 1 && ` ${f.batch.code}`}</LinkButton>)}
      {link && <LinkButton to={link[0]!}>{link[1]}</LinkButton>}</div>
  </Card>
}
function AlertLine({ a }: { a: Attention }) {
  const { t } = useApp()
  const date = useDate()
  const { amount, date: day, use, n } = a.values
  const values = { ...a.values, ...(amount !== undefined && { amount: formatInt(Number(amount)) }), ...(day && { date: date(String(day)) }), ...(n !== undefined && { n: formatInt(Number(n)) }), ...(use && { use: t(`hl.use.${use as 'meat'}`) }), subject: a.subject }
  return <li><a className="item" href={`#${a.link}`}><span className={`alert ${a.severity}`}>{t(`at.${a.kind}`, values)}</span><span className="end">›</span></a></li>
}
function Flock({ f, on }: { f: FlockFacts; on: string }) {
  const { t } = useApp()
  const date = useDate()
  const none = t('site.no_data')
  return <><h3><a href={`#/flock/${f.batch.id}`}>{f.batch.code}</a> <span className="hint">{t(`grp.${f.batch.production_group}`)}</span></h3><dl className="money-lines">
    <div><dt>{t('home.live')}</dt><dd>{formatInt(f.birds)}</dd></div>
    <div><dt>{t('site.age')}</dt><dd>{f.age === null ? none : t('home.days', { n: f.age })}</dd></div>
    <div><dt>{t('site.deaths_on', { date: date(on) })}</dt><dd>{f.deaths === null ? none : formatInt(f.deaths)}</dd></div>
    <div><dt>{t('site.last_weight')}</dt><dd>{f.weight ? <>{(f.weight.grams / 1000).toFixed(2)} kg <span className="hint">{date(f.weight.date)}</span></> : none}</dd></div>
    {(f.eggs || f.batch.production_group === 'layers') && <div><dt>{t('site.last_eggs')}</dt><dd>{f.eggs ? <>{formatInt(f.eggs.total)} <span className="hint">{date(f.eggs.date)}</span></> : none}</dd></div>}
  </dl></>
}

/** The past, worked out from the ledgers. Nothing is shown from before the first record. */
function Timeline({ on, onChange }: { on: string; onChange: (d: string) => void }) {
  const { t, data, today } = useApp()
  const date = useDate()
  const [playing, setPlaying] = useState(false)
  const start = firstDay(data.birds, today)
  const n = start ? daysBetween(start, today) : 0, at = start ? daysBetween(start, on) : 0
  useEffect(() => {
    if (!playing || !start) return
    if (at >= n) { setPlaying(false); return }
    // About twenty seconds for any length of time.
    const id = setTimeout(() => onChange(addDays(start, Math.min(n, at + Math.max(1, Math.round(n / 40))))), 500)
    return () => clearTimeout(id)
  })
  if (!start) return null
  return <Card title={t('site.timeline')}>
    <label className="slide"><span>{on === today ? t('site.today') : date(on)}</span><input type="range" min={0} max={n} value={at} aria-valuetext={date(on)} onChange={(e) => { setPlaying(false); onChange(addDays(start, Number(e.target.value))) }} /></label>
    <div className="row"><Button onClick={() => { if (!playing && at >= n) onChange(start); setPlaying(!playing) }}>{t(playing ? 'site.pause' : 'site.play')}</Button>{on !== today && <Button onClick={() => { setPlaying(false); onChange(today) }}>{t('site.today')}</Button>}</div>
    <p className="hint">{t('site.timeline_note', { date: date(start) })}</p>
  </Card>
}

// ---------------------------------------------------------------- arranging the site

export function ArrangeFarm() {
  const { t, data, actor, notify, today } = useApp()
  const { busy, error, run } = useAction(t)
  const first = usePlan()
  const [plan, setPlan] = useState<Plan>(first.plan)
  const [selected, setSelected] = useState<string | null>(null)
  const [kind, setKind] = useState<SiteObjectKind>('tree')
  const model = useModel(plan, today)
  const object = plan.objects.find((o) => o.id === selected)
  const change = (id: string, part: Partial<SiteObject>) => setPlan((p) => tidy({ ...p, objects: p.objects.map((o) => (o.id === id ? { ...o, ...part } : o)) }))
  const add = (o: Pick<SiteObject, 'kind' | 'house_id'>, [width_cm, depth_cm]: readonly [number, number]) => { const id = newId(); setPlan((p) => tidy({ ...p, objects: [...p.objects, { ...o, id, name: '', x_cm: 0, y_cm: 0, width_cm, depth_cm, turn_deg: 0 }] })); setSelected(id) }
  const name = (o: SiteObject) => model.items.find((i) => i.id === o.id)?.title ?? t(`ob.${o.kind}`)
  const full = plan.objects.length >= MAX_OBJECTS
  return <Page title={t('site.arrange')} back="/farm">
    <Note>{t('site.arrange_note')}</Note>
    <Card><SiteMap model={model} selected={selected} onSelect={setSelected} onMove={(id, x_cm, y_cm) => change(id, { x_cm, y_cm })} label={t('site.map')} />
      <Select label={t('site.object')} value={selected ?? ''} onChange={(v) => setSelected(v || null)} options={[['', t('site.choose')], ...plan.objects.filter((o) => model.items.some((i) => i.id === o.id)).map((o, i) => [o.id, `${i + 1}. ${name(o)}`] as const)]} />
      {object && <ObjectForm key={object.id} o={object} title={name(object)} onChange={(part) => change(object.id, part)} onRemove={() => { setPlan((p) => ({ ...p, objects: p.objects.filter((o) => o.id !== object.id) })); setSelected(null) }} />}
    </Card>
    <Card title={t('site.add')}>
      {notPlaced(plan, data.houses).map((h) => <div key={h.id}><Button disabled={full} onClick={() => add({ kind: 'house', house_id: h.id }, houseSize(h))}>+ {h.name}</Button></div>)}
      <div className="two"><Select label={t('site.kind')} value={kind} onChange={setKind} options={SITE_KINDS.filter((k) => k !== 'house').map((k) => [k, t(`ob.${k}`)] as const)} /><div className="field"><Button disabled={full} onClick={() => add({ kind, house_id: null }, SIZES[kind])}>+ {t('act.add')}</Button></div></div>
      <p className="hint">{t('site.new_house_note')}</p></Card>
    <PlotForm plan={plan} onChange={(part) => setPlan((p) => tidy({ ...p, ...part }))} />
    <Card>{error && <p className="error" role="alert">{error}</p>}<div className="foot"><Button onClick={() => go('/farm')}>{t('act.cancel')}</Button><Button kind="primary" disabled={busy} onClick={() => void run(() => c.saveLayout(actor, plan)).then((ok) => { if (ok) { notify(t('act.saved')); go('/farm') } })}>{t('act.save')}</Button></div></Card>
  </Page>
}
const metres = (cm: number) => String(cm / 100)
/** Typed metres, or nothing while the number is unfinished. */
const cm = (text: string): number | null => { const n = parseNumber(text); return n !== null && n > 0 ? Math.round(n * 100) : null }
function ObjectForm({ o, title, onChange, onRemove }: { o: SiteObject; title: string; onChange: (part: Partial<SiteObject>) => void; onRemove: () => void }) {
  const { t } = useApp()
  const { f, set } = useForm({ width: metres(o.width_cm), depth: metres(o.depth_cm) })
  const size = (key: 'width' | 'depth') => (v: string) => { set(key)(v); const n = cm(v); if (n) onChange(key === 'width' ? { width_cm: n } : { depth_cm: n }) }
  const move = (label: string, sign: string, x: number, y: number) => <Button label={`${title}: ${label}`} onClick={() => onChange({ x_cm: o.x_cm + x, y_cm: o.y_cm + y })}>{sign}</Button>
  return <>
    {o.kind !== 'house' && <TextField optional label={t('f.name')} value={o.name} onChange={(name) => onChange({ name: name.slice(0, 60) })} />}
    <div className="two"><NumField decimal label={t('site.length')} value={f.width} onChange={size('width')} /><NumField decimal label={t('site.width')} value={f.depth} onChange={size('depth')} /></div>
    <div className="row" role="group" aria-label={t('site.move')}>{move(t('site.left'), '←', -100, 0)}{move(t('site.right'), '→', 100, 0)}{move(t('site.up'), '↑', 0, -100)}{move(t('site.down'), '↓', 0, 100)}<Button label={`${title}: ${t('site.turn')}`} onClick={() => onChange({ turn_deg: o.turn_deg + 15 })}>⟳ {o.turn_deg}°</Button></div>
    <p className="hint">{t('site.move_note')}</p>
    <div><Button kind="quiet" onClick={onRemove}>{t('site.remove')}</Button></div>
  </>
}
function PlotForm({ plan, onChange }: { plan: Plan; onChange: (part: Partial<Plan>) => void }) {
  const { t } = useApp()
  const { f, set } = useForm({ width: metres(plan.width_cm), depth: metres(plan.depth_cm) })
  // Applied on leaving the field: a half-typed "1" would push everything into one corner.
  return <Card title={t('site.plot')}><div className="two" onBlur={() => { const width_cm = cm(f.width) ?? plan.width_cm, depth_cm = cm(f.depth) ?? plan.depth_cm; const p = tidy({ ...plan, width_cm, depth_cm }); if (p.width_cm !== plan.width_cm || p.depth_cm !== plan.depth_cm) onChange({ width_cm, depth_cm }); set('width')(metres(p.width_cm)); set('depth')(metres(p.depth_cm)) }}>
    <NumField decimal label={t('site.length')} value={f.width} onChange={set('width')} /><NumField decimal label={t('site.width')} value={f.depth} onChange={set('depth')} /></div></Card>
}
