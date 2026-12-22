import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { go, read, useAction, useLang, useSlow } from '../app-context'
import { Button, Card, Check, Choice, ErrorLine, NumField, Note, opt, Page, Select, TextField } from '../kit'
import { SignIn } from './SignIn'
import { kvGet, kvSet, db, localUserId } from '../../data/db'
import { remote, type Session } from '../../data/remote'
import { requestSync, syncStore } from '../../data/sync'
import { importBackup } from '../../data/backup'
import { createFarm } from '../../data/commands'
import { createDemoFarm } from '../../data/demo'
import { labelsFor } from '../../data/labels'
import { formatInt } from '../../domain/units'
import { today } from '../../domain/dates'
import { GROUPS, type Farm, type Group } from '../../domain/schemas'

interface Draft { step: number; name: string; island: Farm['island']; district: string; area: string; tenure: Farm['tenure']; birds: Record<Group, string>; standard: Farm['construction_standard']; system: Farm['production_system']; water: boolean; power: boolean; start: string }
const EMPTY: Draft = { step: 1, name: '', island: 'unguja', district: '', area: '', tenure: 'undecided', birds: { chotara: '1000', kienyeji: '1000', broiler: '1000', layers: '1000' }, standard: 'standard', system: 'intensive', water: false, power: false, start: today() }

/** After signing in on a new phone: what is happening until a farm appears. */
function Fetching() {
  const { t } = useLang()
  const s = useSyncExternalStore(syncStore.subscribe, syncStore.get)
  const waiting = !s.failed && (s.running || !s.lastSuccess)
  const slow = useSlow(waiting)
  if (s.failed === 'session_expired') return <Card><Note tone="warn">{t('sync.session_expired')}</Note><SignIn /></Card>
  return <Card><div role="status"><p>{t(waiting ? 'on.fetching' : s.failed ? 'on.fetch_failed' : 'on.no_farms')}</p>{slow && <Note tone="warn">{t('app.slow')}</Note>}</div>
    {!waiting && <Button disabled={s.running} onClick={() => requestSync()}>{t(s.running ? 'sync.running' : 'cf.retry')}</Button>}
  </Card>
}

export function Welcome() {
  const { t, lang, setLang } = useLang()
  const { busy, error, run } = useAction(t)
  const [resume, setResume] = useState(false)
  const [signIn, setSignIn] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const session = useLiveQuery(() => kvGet<Session>('session').then((x) => x ?? null))
  useEffect(() => { void kvGet<Draft>('setup').then((d) => setResume(!!d)) }, [])
  return <main className="welcome"><Page title={t('on.title')}><p>{t('on.intro')}</p>
    <Choice label="Lugha / Language" value={lang} onChange={setLang} options={[['sw', 'Kiswahili'], ['en', 'English']]} />
    <div className="stack"><Button kind="primary" wide onClick={() => go('/setup')}>{t(resume ? 'on.resume' : 'on.start')}</Button>
      <Button wide disabled={busy} onClick={() => void run(async () => { await kvSet('farm', await createDemoFarm(await localUserId(), t)); go('/') })}>{busy ? t('act.saving') : t('on.demo')}</Button>
      {remote && !signIn && !session && <Button wide onClick={() => setSignIn(true)}>{t('on.signin')}</Button>}
      <Button kind="quiet" wide onClick={() => file.current?.click()}>{t('on.restore')}</Button></div>
    <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(async () => { await kvSet('farm', await importBackup(await f.text())); go('/') }) }} />
    <ErrorLine text={error} />{session ? <Fetching /> : signIn && <Card><SignIn /></Card>}
  </Page></main>
}

export function Setup({ userId }: { userId: string }) {
  const { t } = useLang()
  const { busy, error, run } = useAction(t)
  const [d, setD] = useState<Draft | null>(null)
  useEffect(() => { void kvGet<Draft>('setup').then((x) => setD({ ...EMPTY, ...x })) }, [])
  if (!d) return null
  // Saved on every change, so closing the app mid-way loses nothing.
  const update = (patch: Partial<Draft>) => { const next = { ...d, ...patch }; setD(next); void kvSet('setup', next) }
  const birds = () => Object.fromEntries(GROUPS.map((g) => [g, read.int(d.birds[g], t(`grp.${g}`), 0)])) as Record<Group, number>
  const next = () => run(async () => {
    if (d.step === 1) { read.text(d.name, t('farm.name')); read.optionalInt(d.area, t('farm.area')) }
    if (d.step === 2) birds()
    if (d.step < 3) { update({ step: d.step + 1 }); window.scrollTo(0, 0); return }
    const id = await createFarm(userId, {
      name: read.text(d.name, t('farm.name')), island: d.island, district: d.district, tenure: d.tenure, area_m2: read.optionalInt(d.area, t('farm.area')), construction_standard: d.standard, production_system: d.system, water_available: d.water, electricity_available: d.power, planned_start: read.date(d.start, t('farm.start')), birds: birds(), ...labelsFor(t),
    })
    await kvSet('farm', id)
    await db.kv.delete('setup')
    // Asks the browser not to clear farm records when the phone is low on space.
    void navigator.storage?.persist?.()
    go('/')
  })
  const total = GROUPS.reduce((a, g) => a + (Number(d.birds[g].replaceAll(',', '')) || 0), 0)
  return <main className="welcome"><Page title={t(`on.s${d.step as 1 | 2 | 3}`)}><p className="hint">{t('on.step', { n: d.step, total: 3 })}. {t('on.saved_auto')}</p>
    <form onSubmit={(e) => { e.preventDefault(); void next() }}><Card>
      {d.step === 1 && <><TextField label={t('farm.name')} value={d.name} onChange={(name) => update({ name })} /><Choice label={t('farm.island')} value={d.island} onChange={(island) => update({ island })} options={opt(['unguja', 'pemba', 'other'] as const, (x) => t(`island.${x}`))} /><TextField optional label={t('farm.district')} value={d.district} onChange={(district) => update({ district })} /><NumField optional label={t('farm.area')} value={d.area} onChange={(area) => update({ area })} /><Select label={t('farm.tenure')} value={d.tenure} onChange={(tenure) => update({ tenure })} options={opt(['undecided', 'owned', 'lease', 'other'] as const, (x) => t(`tenure.${x}`))} /></>}
      {d.step === 2 && <><p className="hint">{t('on.birds_note')}</p>{GROUPS.map((g) => <NumField key={g} label={t(`grp.${g}`)} hint={t(`grp.desc.${g}`)} value={d.birds[g]} onChange={(v) => update({ birds: { ...d.birds, [g]: v } })} />)}<strong>{t('on.total_birds', { n: formatInt(total) })}</strong></>}
      {d.step === 3 && <><Choice label={t('farm.standard')} value={d.standard} onChange={(standard) => update({ standard })} options={opt(['basic', 'standard', 'improved'] as const, (x) => t(`standard.${x}`))} /><Choice label={t('farm.system')} value={d.system} onChange={(system) => update({ system })} options={opt(['intensive', 'semi_intensive', 'free_range'] as const, (x) => t(`system.${x}`))} /><Check label={t('farm.water')} value={d.water} onChange={(water) => update({ water })} /><Check label={t('farm.power')} value={d.power} onChange={(power) => update({ power })} /><TextField type="date" label={t('farm.start')} value={d.start} onChange={(start) => update({ start })} /></>}
    </Card><ErrorLine text={error} /><div className="foot"><Button onClick={() => (d.step > 1 ? update({ step: d.step - 1 }) : go('/'))}>{t('nav.back')}</Button><Button type="submit" kind="primary" disabled={busy}>{d.step === 3 ? t('on.finish') : t('act.next')}</Button></div></form>
  </Page></main>
}
