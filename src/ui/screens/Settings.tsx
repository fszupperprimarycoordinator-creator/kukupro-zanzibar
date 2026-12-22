import { useRef, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { errorText, go, read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Check, Choice, DataTable, Empty, ErrorLine, FormFoot, Note, NumField, opt, Page, Select, Sheet, TextField, useDate } from '../kit'
import { SignIn } from './SignIn'
import { db, kvGet, kvSet, type Operation } from '../../data/db'
import { remote, type Session } from '../../data/remote'
import { differences, discard, keepMine, requestSync, retry, signOutAndClear, syncStore, withDependents } from '../../data/sync'
import { exportBackup, importBackup } from '../../data/backup'
import * as c from '../../data/commands'
import { download } from '../../reports/export'
import { AppError } from '../../domain/errors'
import { dateInZone } from '../../domain/dates'
import type { Key } from '../../i18n'
import { isKey } from '../../i18n'
import type { Farm, Membership } from '../../domain/schemas'

export function Settings() {
  const { t, lang, setLang, data, actor } = useApp()
  const can = useCan()
  const date = useDate()
  const [open, setOpen] = useState<'farm' | null>(null)
  const { busy, error, run } = useAction(t)
  const file = useRef<HTMLInputElement>(null)
  const [withFiles, setWithFiles] = useState(true)
  const stored = data.documents.filter((d) => d.status === 'active').length
  const megabytes = data.documents.filter((d) => d.status === 'active').reduce((sum, d) => sum + d.size_bytes, 0) * 1.34 / 1_048_576
  const farms = useLiveQuery(() => db.farms.toArray()) ?? []
  const audit = useLiveQuery(() => db.audit_events.where('farm_id').equals(actor.farmId).toArray(), [actor.farmId]) ?? []
  return <Page title={t('nav.settings')}>
    <Card title={t('set.language')}><Choice label="" value={lang} onChange={setLang} options={[['sw', 'Kiswahili'], ['en', 'English']]} /></Card>
    <SyncCard />
    {can('team') && <Team />}
    {can('farm.edit') && <Card title={t('set.farm')} actions={<Button kind="quiet" onClick={() => setOpen('farm')}>{t('act.edit')}</Button>}><p>{data.farm.name}<br /><span className="hint">{[data.farm.district, t(`island.${data.farm.island}`)].filter(Boolean).join(', ')}</span></p></Card>}
    <Card title={t('set.farms')} actions={<Button kind="quiet" onClick={() => go('/setup')}>+ {t('set.new_farm')}</Button>}><ul className="list">{farms.map((f) => <li key={f.id}><div className="item"><span>{f.name}</span><span className="end">{f.id === actor.farmId ? <Badge tone="good">{t('set.current')}</Badge> : <Button onClick={() => void kvSet('farm', f.id).then(() => go('/'))}>{t('set.open')}</Button>}</span></div></li>)}</ul></Card>
    {can('farm.edit') && <Card title={t('set.backup')}><p className="hint">{t('set.backup_text')}</p>{stored > 0 && <Check label={t('set.with_files', { n: stored, mb: Math.ceil(megabytes) })} value={withFiles} onChange={setWithFiles} />}<ErrorLine text={error} /><div className="row"><Button disabled={busy} onClick={() => void run(async () => download(new Blob([await exportBackup(actor.farmId, withFiles)], { type: 'application/json' }), `kukupro-backup-${dateInZone(new Date(), data.farm.timezone)}.json`))}>{t('set.export')}</Button><Button disabled={busy} onClick={() => file.current?.click()}>{t('on.restore')}</Button><input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(async () => { await kvSet('farm', await importBackup(await f.text())); go('/') }) }} /></div></Card>}
    {can('audit') && <Card title={t('set.history')}>{audit.length === 0 ? <Empty>{t('set.no_history')}</Empty> : <DataTable label={t('set.history')} head={[{ title: t('f.date') }, { title: t('f.record') }, { title: t('f.reason') }]} rows={audit.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50).map((a) => [date(dateInZone(new Date(a.created_at), data.farm.timezone)), isKey(`op.${a.action}`) ? t(`op.${a.action}` as Key) : a.action, a.reason])} />}</Card>}
    <Card title={t('set.privacy')}><p>{t('set.privacy_text')}</p></Card>
    {open === 'farm' && <FarmForm farm={data.farm} onClose={() => setOpen(null)} />}
  </Page>
}

function SyncCard() {
  const { t, lang, data } = useApp()
  const s = useSyncExternalStore(syncStore.subscribe, syncStore.get)
  const { busy, error, run } = useAction(t)
  const session = useLiveQuery(() => kvGet<Session>('session').then((x) => x ?? null))
  const ops = useLiveQuery(() => db.ops.toArray()) ?? []
  const issues = ops.filter((o) => o.status !== 'pending')
  return <Card title={t('set.sync')}>
    {!remote ? <Note>{t('sync.no_server')}</Note> : !session ? <SignIn /> : <>
      <p>{t('sync.signed_in', { phone: session.phone ? `+${session.phone.replace(/^\+/, '')}` : '' })}<br /><span className="hint">{s.lastSuccess ? t('sync.last', { time: new Intl.DateTimeFormat(lang === 'sw' ? 'sw-TZ' : 'en-GB', { timeStyle: 'short', timeZone: data.farm.timezone }).format(s.lastSuccess) }) : ''}{ops.length > 0 && ` · ${t('sync.waiting', { n: ops.length })}`}</span></p>
      {s.failed && <Note tone="warn">{t(s.failed === 'session_expired' ? 'sync.session_expired' : 'sync.unreachable')}</Note>}
      {s.failed === 'session_expired' && <SignIn />}
      <ErrorLine text={error} />
      <div className="row"><Button kind="primary" disabled={s.running || !s.online} onClick={() => requestSync()}>{t(s.running ? 'sync.running' : 'sync.now')}</Button><Button kind="quiet" disabled={busy} onClick={() => void run(signOutAndClear)}>{t('sync.sign_out')}</Button></div>
    </>}
    {issues.length > 0 && <><h3>{t('cf.title')}</h3>{issues.map((o) => <Issue key={o.seq} op={o} />)}</>}
  </Card>
}
const plain = (v: unknown): string => (v === null || v === '' ? '–' : typeof v === 'object' ? '…' : String(v))
const FIELD: Record<string, Key> = { objects: 'nav.farm', width_cm: 'site.plot', depth_cm: 'site.plot', repeat_days: 'task.repeat', assigned_to: 'task.for', urgent: 'sev.urgent', kind: 'doc.kind', doc_date: 'doc.date', expiry_date: 'doc.expiry', supplier_id: 'f.supplier', expected_date: 'po.expected', lines: 'po.goods', terms: 'po.terms', close_reason: 'f.reason', supplies: 'sup.supplies', area: 'buyer.area', checked_on: 'sup.checked', growth_profile_id: 'gr.target', hatch_date: 'flock.hatched', points: 'gr.targets', withdrawal_policy: 'farm.withdrawal', source_ref: 'hl.source_ref', meat_days: 'hl.meat', egg_days: 'hl.egg', due_date: 'hl.due', title: 'f.name', name: 'f.name', notes: 'f.notes', breed: 'flock.breed', supplier: 'f.supplier', code: 'flock.code', house_id: 'f.house', status: 'f.status', phone: 'f.phone', district: 'farm.district', role: 'team.role', active: 'team.active', capacity: 'house.capacity', quantity_milli: 'f.quantity', unit_price_tzs: 'f.price', source: 'bud.source', label: 'f.name', birds_ordered: 'flock.ordered', arrival_date: 'flock.arrived' }
function Issue({ op }: { op: Operation }) {
  const { t } = useApp()
  const { busy, error, run } = useAction(t)
  const later = (useLiveQuery(() => withDependents(op.seq!), [op.seq, op.status])?.length ?? 1) - 1
  const diffs = differences(op)
  const reason = op.error === 'negative_birds' ? t('err.server_negative_birds') : op.error === 'not_found_or_forbidden' ? t('err.forbidden') : errorText(new AppError(op.error ?? 'unknown'), t)
  return <div className="card"><strong>{isKey(`op.${op.label}`) ? t(`op.${op.label}` as Key) : op.label}</strong>
    <p>{op.status === 'conflict' ? t('cf.conflict') : t('cf.rejected', { reason })}</p>
    {op.status === 'conflict' && (diffs.length ? <DataTable label={t('cf.title')} head={[{ title: t('cf.field') }, { title: t('cf.mine') }, { title: t('cf.theirs') }]} rows={diffs.map((d) => [FIELD[d.field] ? t(FIELD[d.field]!) : d.field, plain(d.mine), plain(d.theirs)])} /> : <p className="hint">{t('cf.no_diff')}</p>)}
    {later > 0 && <Note tone="warn">{t('cf.also', { n: later })}</Note>}<ErrorLine text={error} />
    <div className="row">{op.status === 'conflict' ? <><Button disabled={busy} onClick={() => void run(async () => { await keepMine(op.seq!); requestSync() })}>{t('cf.keep_mine')}</Button><Button disabled={busy} onClick={() => void run(async () => { await discard(op.seq!); requestSync() })}>{t('cf.use_theirs')}</Button></> : <><Button disabled={busy} onClick={() => void run(() => retry(op.seq!))}>{t('cf.retry')}</Button><Button disabled={busy} onClick={() => void run(async () => { await discard(op.seq!); requestSync() })}>{t('cf.discard')}</Button></>}</div>
  </div>
}

function Team() {
  const { t, actor } = useApp()
  const members = useLiveQuery(() => db.farm_memberships.where('farm_id').equals(actor.farmId).toArray(), [actor.farmId]) ?? []
  const session = useLiveQuery(() => kvGet<Session>('session').then((x) => x ?? null))
  const [open, setOpen] = useState<Membership | 'new' | null>(null)
  return <Card title={t('set.team')} actions={session && <Button kind="quiet" onClick={() => setOpen('new')}>+ {t('team.add')}</Button>}>
    {!session ? <Note>{t('team.local')}</Note> : <><p className="hint">{t('team.note')}</p><ul className="list">{members.map((m) => <li key={m.id}><button className="item" onClick={() => setOpen(m)}><span><strong>{m.display_name}</strong><br /><span className="hint">{t(`role.${m.role}`)} · {m.phone}</span></span><span className="end">{!m.active ? <Badge>{t('team.off')}</Badge> : !m.user_id && <Badge tone="warn">{t('team.waiting')}</Badge>}</span></button></li>)}</ul></>}
    {open && <MemberForm member={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
  </Card>
}
function MemberForm({ member, onClose }: { member: Membership | null; onClose: () => void }) {
  const { t, actor, data } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ name: member?.display_name ?? '', phone: member?.phone ?? '+255', role: member?.role ?? ('worker' as Membership['role']), houses: member?.house_ids ?? ([] as string[]), active: member?.active ?? true })
  // Buyer and administrator roles exist on the server but have no screens yet, so they are not offered.
  const roles = (['owner', 'manager', 'worker', 'vet'] as const)
  return <Sheet title={member?.display_name ?? t('team.add')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.saveMember(actor, member?.id ?? null, { display_name: read.text(f.name, t('f.name')), phone: read.text(f.phone, t('f.phone')).replace(/[\s-]/g, ''), role: f.role, house_ids: f.role === 'worker' ? f.houses : [], active: f.active })).then((ok) => ok && onClose()) }}>
    <TextField label={t('f.name')} value={f.name} onChange={set('name')} /><TextField type="tel" label={t('f.phone')} hint={t('sync.phone_help')} value={f.phone} onChange={set('phone')} />
    <Select label={t('team.role')} value={f.role} onChange={set('role')} options={opt(roles, (r) => t(`role.${r}`))} hint={roles.includes(f.role as 'owner') ? t(`role.help.${f.role as 'owner'}`) : undefined} />
    {f.role === 'worker' && <fieldset><legend>{t('team.houses')}</legend>{data.houses.filter((h) => h.active).map((h) => <Check key={h.id} label={h.name} value={f.houses.includes(h.id)} onChange={(on) => set('houses')(on ? [...f.houses, h.id] : f.houses.filter((x) => x !== h.id))} />)}</fieldset>}
    {member && <Check label={t('team.active')} value={f.active} onChange={set('active')} />}<FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
function FarmForm({ farm, onClose }: { farm: Farm; onClose: () => void }) {
  const { t, actor } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ name: farm.name, island: farm.island, district: farm.district, area: farm.area_m2 === null ? '' : String(farm.area_m2), tenure: farm.tenure, alert: String(farm.mortality_alert_pct), policy: farm.withdrawal_policy })
  return <Sheet title={t('set.farm')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(() => c.updateFarm(actor, { name: read.text(f.name, t('farm.name')), island: f.island, district: f.district, area_m2: read.optionalInt(f.area, t('farm.area')), tenure: f.tenure, mortality_alert_pct: read.number(f.alert, t('farm.alert')), withdrawal_policy: f.policy })).then((ok) => ok && onClose()) }}>
    <TextField label={t('farm.name')} value={f.name} onChange={set('name')} /><Select label={t('farm.island')} value={f.island} onChange={set('island')} options={opt(['unguja', 'pemba', 'other'] as const, (x) => t(`island.${x}`))} /><TextField optional label={t('farm.district')} value={f.district} onChange={set('district')} /><NumField optional label={t('farm.area')} value={f.area} onChange={set('area')} /><Select label={t('farm.tenure')} value={f.tenure} onChange={set('tenure')} options={opt(['owned', 'lease', 'other', 'undecided'] as const, (x) => t(`tenure.${x}`))} /><NumField decimal label={t('farm.alert')} value={f.alert} onChange={set('alert')} /><Select label={t('farm.withdrawal')} hint={t('farm.withdrawal_help')} value={f.policy} onChange={set('policy')} options={opt(['block', 'warn'] as const, (x) => t(`farm.withdrawal.${x}`))} /><FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
