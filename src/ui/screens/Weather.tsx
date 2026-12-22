import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { read, useAction, useApp, useCan, useForm } from '../app-context'
import { Button, Card, Check, Choice, CorrectSheet, DataTable, Empty, ErrorLine, FormFoot, Note, NumField, Page, Select, Sheet, TextField, useDate } from '../kit'
import * as c from '../../data/commands'
import { newId } from '../../data/db'
import { choosePlace, forecastOffered, forgetPlace, refreshForecast, savedForecast } from '../../data/weather'
import type { WeatherObservation } from '../../domain/schemas'
import { AppError } from '../../domain/errors'

export function Weather() {
  const { t, data, actor } = useApp()
  const can = useCan()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<WeatherObservation | 'new' | null>(null)
  const rows = data.weather.filter((w) => w.status === 'active').sort((a, b) => b.observed_on.localeCompare(a.observed_on) || b.observed_time.localeCompare(a.observed_time))
  const place = (w: WeatherObservation) => (w.house_id ? data.houses.find((h) => h.id === w.house_id)?.name ?? t('site.other_house') : t('wx.outdoors'))
  const facts = (w: WeatherObservation) => [w.temperature_c !== null && `${w.temperature_c} °C`, w.humidity_pct !== null && t('wx.humidity_n', { n: w.humidity_pct }), w.rain && t(`wx.rain.${w.rain}`)].filter(Boolean).join(' · ')
  return <Page title={t('nav.weather')} actions={can('log.write') && <Button kind="primary" onClick={() => setOpen('new')}>{t('wx.record')}</Button>}>
    <ForecastCard />
    <Card title={t('wx.readings')} actions={rows.length > 0 && <a href="#/reports/weather">{t('nav.reports')}</a>}>{rows.length === 0 ? <Empty>{t('wx.none')}</Empty> : <ul className="list">{rows.slice(0, 60).map((w) => <li key={w.id}><div className="item"><span><strong>{facts(w)}</strong><br /><span className="hint">{[`${date(w.observed_on)}, ${w.observed_time}`, place(w), w.notes].filter(Boolean).join(' · ')}</span></span><span className="end">{can('flock.manage') && <Button kind="quiet" label={`${t('act.remove')}: ${date(w.observed_on)} ${w.observed_time}`} onClick={() => setOpen(w)}>{t('act.remove')}</Button>}</span></div></li>)}</ul>}
      <p className="hint">{t('wx.no_rules')}</p></Card>
    {open === 'new' && <ReadingForm onClose={() => setOpen(null)} />}
    {open && typeof open === 'object' && <CorrectSheet title={t('act.remove')} note={t('mk.remove_note')} label={t('act.remove')} busy={busy} error={error} onClose={() => { setOpen(null); setError(null) }} onSave={(reason) => run(() => c.voidWeather(actor, open.id, reason)).then((ok) => { if (ok) setOpen(null) })} />}
  </Page>
}

function ForecastCard() {
  const { t, lang, data, actor, today } = useApp()
  const farmId = actor.farmId, zone = data.farm.timezone
  const saved = useLiveQuery(() => savedForecast(farmId).then((s) => s ?? null), [farmId])
  // Only while this screen is open and visible.
  useEffect(() => {
    if (!forecastOffered || !saved) return
    const ask = () => { if (!document.hidden && navigator.onLine) void refreshForecast(farmId, zone) }
    ask()
    const id = setInterval(ask, 60_000)
    return () => clearInterval(id)
  }, [farmId, zone, saved?.nextAt, saved === null])
  if (!forecastOffered) return <Card title={t('wx.forecast')}><p>{t('wx.not_connected')}</p></Card>
  if (saved === undefined) return null
  if (!saved) return <Card title={t('wx.forecast')}><PlaceForm /></Card>
  const f = saved.forecast, time = (ms: number) => new Intl.DateTimeFormat(lang === 'sw' ? 'sw-TZ' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(ms)
  const day = (d: string) => new Intl.DateTimeFormat(lang === 'sw' ? 'sw-TZ' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
  const days = f?.days.filter((d) => d.date >= today) ?? []
  return <Card title={t('wx.forecast')}>
    {saved.failed && <Note tone="warn">{t(f ? 'wx.failed_old' : 'wx.failed')}</Note>}
    {!f && !saved.failed && <p role="status">{t(navigator.onLine ? 'app.loading' : 'wx.offline')}</p>}
    {f && saved.fetchedAt && <><p><strong>{t('wx.fetched', { time: time(saved.fetchedAt) })}</strong></p>
      {days.length === 0 ? <Empty>{t('wx.expired')}</Empty> : <div className="tight"><DataTable label={t('wx.forecast')} head={[{ title: t('wx.day') }, { title: '°C', num: true }, { title: `${t('wx.rain')} mm`, num: true }, { title: `${t('wx.humidity_max')} %`, num: true }]} rows={days.map((d) => [d.date === today ? t('wx.rest_today') : day(d.date), `${d.low}–${d.high}`, d.rain ?? '–', d.humidity ?? '–'])} /></div>}
      <p className="hint">{t('wx.outside_only')}</p>
      <p className="hint">{t('wx.credit')} <a href="https://api.met.no/" target="_blank" rel="noreferrer">MET Norway</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. {t('wx.changed')}</p></>}
    <p className="hint">{t('wx.place_is', { lat: saved.place.lat, lon: saved.place.lon })}</p><div><Button kind="quiet" onClick={() => void forgetPlace(farmId)}>{t('wx.stop')}</Button></div>
  </Card>
}
/** Town centres, so that nobody has to give the farm's own position. */
const TOWNS = { town: { lat: -6.16, lon: 39.2, name: 'Zanzibar (Mjini)' }, chake: { lat: -5.25, lon: 39.77, name: 'Chake Chake' } } as const
function PlaceForm() {
  const { t, actor, data } = useApp()
  const { busy, error, run } = useAction(t)
  const [agreed, setAgreed] = useState(false)
  const { f, set } = useForm({ where: (data.farm.island === 'pemba' ? 'chake' : data.farm.island === 'other' ? 'own' : 'town') as 'town' | 'chake' | 'phone' | 'own', lat: '', lon: '' })
  const find = async () => {
    if (f.where === 'town' || f.where === 'chake') return TOWNS[f.where]
    if (f.where === 'phone') return new Promise<{ lat: number; lon: number }>((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), () => no(new AppError('no_position')), { timeout: 20_000, maximumAge: 3_600_000 }) : no(new AppError('no_position')))
    // The minus sign is typed as "-6.16"; the number reader is for amounts, so read it plainly here.
    const degrees = (text: string, limit: number) => { const n = Number(text.trim().replace(',', '.').replace('−', '-')); if (!text.trim() || !Number.isFinite(n) || Math.abs(n) > limit) throw new AppError('bad_position'); return n }
    return { lat: degrees(f.lat, 90), lon: degrees(f.lon, 180) }
  }
  return <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await choosePlace(actor.farmId, await find()) }) }}>
    <p>{t('wx.offer')}</p>
    <Select label={t('wx.for_where')} value={f.where} onChange={set('where')} options={[['town', TOWNS.town.name], ['chake', TOWNS.chake.name], ['phone', t('wx.phone_place')], ['own', t('wx.type_place')]]} />
    {f.where === 'own' && <div className="two"><TextField label={t('wx.lat')} hint="-6.16" value={f.lat} onChange={set('lat')} /><TextField label={t('wx.lon')} hint="39.20" value={f.lon} onChange={set('lon')} /></div>}
    <Note>{t('wx.sent')}</Note>
    <Check label={t('wx.agree')} value={agreed} onChange={setAgreed} /><ErrorLine text={error} />
    <div><Button type="submit" kind="primary" disabled={!agreed || busy}>{t('wx.show')}</Button></div>
  </form>
}
function ReadingForm({ onClose }: { onClose: () => void }) {
  const { t, data, actor, today, notify } = useApp()
  const { busy, error, run } = useAction(t)
  const [id] = useState(newId)
  const { f, set } = useForm(() => ({ date: today, time: new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: data.farm.timezone }).format(new Date()), house: '', temperature: '', humidity: '', rain: '' as '' | 'none' | 'light' | 'heavy', notes: '' }))
  return <Sheet title={t('wx.record')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    await c.recordWeather(actor, id, { observed_on: read.date(f.date, t('f.date')), observed_time: f.time, house_id: f.house || null, temperature_c: f.temperature.trim() ? read.number(f.temperature, t('wx.temp')) : null, humidity_pct: read.optionalInt(f.humidity, t('wx.humidity')), rain: f.house ? null : f.rain || null, notes: f.notes })
    notify(t('act.saved'))
  }).then((ok) => ok && onClose()) }}>
    <Select label={t('wx.where')} value={f.house} onChange={set('house')} options={[['', t('wx.outdoors')], ...data.houses.filter((h) => h.active).map((h) => [h.id, h.name] as const)]} hint={t('wx.where_help')} />
    <div className="two"><NumField optional decimal label={`${t('wx.temp')} (°C)`} value={f.temperature} onChange={set('temperature')} /><NumField optional label={`${t('wx.humidity')} (%)`} value={f.humidity} onChange={set('humidity')} /></div>
    {!f.house && <Choice label={t('wx.rain')} value={f.rain} onChange={set('rain')} options={[['', '–'], ...(['none', 'light', 'heavy'] as const).map((r) => [r, t(`wx.rain.${r}`)] as const)]} />}
    <div className="two"><TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /><TextField type="time" label={t('wx.time')} value={f.time} onChange={set('time')} /></div>
    <TextField optional label={t('f.notes')} value={f.notes} onChange={set('notes')} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
