import { Component, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { AppContext, LangContext, useApp, useCan, useFarmData, useLang, useRoute, type AppState } from './app-context'
import { Button, Card, Empty, Page } from './kit'
import { translator, type Key, type Lang } from '../i18n'
import { db, kvGet, localUserId } from '../data/db'
import { remote, type Session } from '../data/remote'
import { syncStore, type AccessMap } from '../data/sync'
import { today } from '../domain/dates'
import type { Permission } from '../domain/permissions'
import { Home } from './screens/Home'
import { Log } from './screens/Log'
import { Flock, Flocks } from './screens/Flocks'
import { Health } from './screens/Health'
import { Growth } from './screens/Growth'
import { OrderForm, OrderPage, Purchases, SupplierPage } from './screens/Purchases'
import { DocumentPage, Documents } from './screens/Documents'
import { TaskPage, Tasks } from './screens/Tasks'
import { Stock, StockItem } from './screens/Stock'
import { NewSale, SalePage, Sales } from './screens/Sales'
import { ArrangeFarm, Farm } from './screens/Farm'
import { Market, PricePage } from './screens/Market'
import { Weather } from './screens/Weather'
import { Finance } from './screens/Finance'
import { BudgetScreen } from './screens/BudgetScreen'
import { Reports } from './screens/Reports'
import { Settings } from './screens/Settings'
import { Setup, Welcome } from './screens/Onboarding'

const NAV: { path: string; label: Key; needs?: Permission; icon: string; tab?: boolean }[] = [
  { path: '/', label: 'nav.home', icon: 'M3 11 12 4l9 7v9h-6v-6H9v6H3z', tab: true },
  { path: '/log', label: 'nav.log', needs: 'log.write', icon: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5', tab: true },
  { path: '/flocks', label: 'nav.flocks', icon: 'M5 13c0-4 3-6 6-6l1-3 2 3c3 1 4 3 4 6l2 1-3 1c-1 3-3 4-6 4-4 0-6-3-6-6zM15 10h.01', tab: true },
  { path: '/sales', label: 'nav.sales', needs: 'sales', icon: 'M4 6h16v12H4zM12 9v6M9 12h6', tab: true },
  { path: '/farm', label: 'nav.farm', icon: '' },
  { path: '/tasks', label: 'nav.tasks', icon: '' },
  { path: '/health', label: 'nav.health', icon: '' },
  { path: '/growth', label: 'nav.growth', icon: '' },
  { path: '/stock', label: 'nav.stock', needs: 'stock.read', icon: '' },
  { path: '/purchases', label: 'nav.purchases', needs: 'stock.manage', icon: '' },
  { path: '/market', label: 'nav.market', needs: 'sales', icon: '' },
  { path: '/weather', label: 'nav.weather', icon: '' },
  { path: '/finance', label: 'nav.finance', needs: 'finance', icon: '' },
  { path: '/budget', label: 'nav.budget', needs: 'finance', icon: '' },
  { path: '/documents', label: 'nav.documents', icon: '' },
  { path: '/reports', label: 'nav.reports', icon: '' },
  { path: '/settings', label: 'nav.settings', icon: '' },
]
const LATER: Key[] = ['nav.voice', 'nav.advisor']

function useSetting<T>(key: string): T | null | undefined {
  return useLiveQuery(() => kvGet<T>(key).then((v) => v ?? null), [key])
}

export function App() {
  const [lang, setLangState] = useState<Lang>(() => { try { return localStorage.getItem('lang') === 'en' ? 'en' : 'sw' } catch { return 'sw' } })
  const t = useMemo(() => translator(lang), [lang])
  const setLang = useCallback((l: Lang) => { setLangState(l); try { localStorage.setItem('lang', l) } catch { /* the choice then lasts for this visit only */ } }, [])
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const language = useMemo(() => ({ t, lang, setLang }), [t, lang, setLang])
  return <LangContext.Provider value={language}><Boundary><Root /></Boundary></LangContext.Provider>
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  static contextType = LangContext
  declare context: React.ContextType<typeof LangContext>
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: unknown) { console.error(e) }
  render() {
    if (!this.state.failed) return this.props.children
    const t = this.context!.t
    return <div className="center" role="alert"><p>{t('app.crash')}</p><Button kind="primary" onClick={() => { window.location.hash = '/'; window.location.reload() }}>{t('app.reload')}</Button></div>
  }
}

function Root() {
  const { t, lang, setLang } = useLang()
  const route = useRoute()
  const [localId, setLocalId] = useState<string | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [day, setDay] = useState('')
  const chosen = useSetting<string>('farm')
  const session = useSetting<Session>('session')
  const access = useSetting<AccessMap>('access')
  const farms = useLiveQuery(() => db.farms.toArray())
  const farm = farms?.find((f) => f.id === chosen) ?? farms?.[0]
  const data = useFarmData(farm?.id ?? null)
  useEffect(() => { localUserId().then(setLocalId, () => setBlocked(true)) }, [])
  // Screens left open overnight must move to the new day.
  const zone = farm?.timezone
  useEffect(() => { const tick = () => setDay(today(zone)); tick(); const id = setInterval(tick, 30_000); return () => clearInterval(id) }, [zone])
  const notify = useCallback((text: string) => setToast(text), [])
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 3500); return () => clearTimeout(id) }, [toast])

  const userId = session?.user_id ?? localId
  const farmId = farm?.id
  const actor = useMemo(() => (farmId && userId ? { userId, farmId } : null), [farmId, userId])
  if (blocked) return <div className="center" role="alert"><p>{t('app.storage')}</p></div>
  if (chosen === undefined || session === undefined || access === undefined || !farms || !userId || !day) return <div className="center" role="status">{t('app.loading')}</div>
  if (route === '/setup') return <><Kanga /><Setup userId={userId} /></>
  if (!farm) return <><Kanga /><Welcome /><UpdateNotice /></>
  if (!data || data.farm.id !== farm.id || !actor) return <div className="center" role="status">{t('app.loading')}</div>
  // A farm made on this device and never synced belongs to whoever holds the device.
  const role = access?.[farm.id]?.role ?? (farm.version === 0 ? 'owner' : null)
  const state: AppState = { t, lang, setLang, data, actor, role, today: day, notify }
  return <AppContext.Provider value={state}><Shell route={route} />{toast && <div className="toast" role="status">{toast}</div>}<UpdateNotice /></AppContext.Provider>
}
const Kanga = () => <div className="kanga" aria-hidden="true" />

function UpdateNotice() {
  const { t } = useLang()
  const { needRefresh: [ready], updateServiceWorker } = useRegisterSW()
  return ready ? <div className="toast row" role="status">{t('app.update')}<Button onClick={() => void updateServiceWorker(true)}>{t('app.update_now')}</Button></div> : null
}

function SyncPill() {
  const { t } = useApp()
  const s = useSyncExternalStore(syncStore.subscribe, syncStore.get)
  const session = useSetting<Session>('session')
  const counts = useLiveQuery(async () => ({ waiting: await db.ops.where('status').equals('pending').count() + await db.files.where('state').anyOf('upload', 'delete').count(), issues: await db.ops.where('status').anyOf('conflict', 'rejected').count() + await db.files.where('state').equals('failed').count() })) ?? { waiting: 0, issues: 0 }
  const [tone, label] = counts.issues ? ['bad', t('sync.issues', { n: counts.issues })] : !remote || !session ? ['off', s.online ? t('sync.local') : t('sync.offline')]
    : !s.online ? ['off', counts.waiting ? `${t('sync.offline')} · ${t('sync.waiting', { n: counts.waiting })}` : t('sync.offline')] : s.running ? ['wait', t('sync.running')] : s.failed ? ['bad', t('sync.failed')]
    : counts.waiting ? ['wait', t('sync.waiting', { n: counts.waiting })] : ['ok', t('sync.ok')]
  return <span role="status"><a className={`pill ${tone}`} href="#/settings"><i aria-hidden="true" />{label}</a></span>
}

function Shell({ route }: { route: string }) {
  const { t, data, lang, setLang } = useApp()
  const can = useCan()
  const [, first = '', ...rest] = route.split('/')
  const here = first === 'flock' ? '/flocks' : first === 'sale' ? '/sales' : first === 'order' || first === 'supplier' ? '/purchases' : first === 'task' ? '/tasks' : first === 'document' ? '/documents' : `/${first}`
  const items = NAV.filter((n) => !n.needs || can(n.needs))
  const inTabs = items.some((n) => n.tab && n.path === here)
  const link = (n: (typeof NAV)[number]) => <a key={n.path} href={`#${n.path}`} aria-current={here === n.path ? 'page' : undefined}>{n.tab && <svg className="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={n.icon} /></svg>}{t(n.label)}</a>
  return <div className="shell"><a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }}>{t('nav.main')} ›</a>
    <header className="top"><div className="top-in"><strong>{data.farm.name}</strong><button className="pill" lang={lang === 'sw' ? 'en' : 'sw'} aria-label={lang === 'sw' ? 'EN, English' : 'SW, Kiswahili'} onClick={() => setLang(lang === 'sw' ? 'en' : 'sw')}>{lang === 'sw' ? 'EN' : 'SW'}</button><SyncPill /></div><Kanga />{data.farm.is_demo && <p className="demo">{t('demo.banner')}</p>}</header>
    <nav className="side" aria-label={t('nav.main')}>{items.map((n) => <a key={n.path} href={`#${n.path}`} aria-current={here === n.path ? 'page' : undefined}>{t(n.label)}</a>)}<a href="#/more" aria-current={here === '/more' ? 'page' : undefined}>{t('nav.later')}</a></nav>
    <main id="main" tabIndex={-1}><Screen first={first} rest={rest} key={route} /></main>
    <nav className="tabs" aria-label={t('nav.main')}>{items.filter((n) => n.tab).map(link)}<a href="#/more" aria-current={!inTabs ? 'page' : undefined}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>{t('nav.more')}</a></nav>
  </div>
}

const NEEDS: Record<string, Permission> = { '': 'flock.read', flocks: 'flock.read', flock: 'flock.read', log: 'log.write', health: 'flock.read', growth: 'flock.read', stock: 'stock.read', purchases: 'stock.manage', supplier: 'stock.manage', order: 'stock.manage', sales: 'sales', sale: 'sales', finance: 'finance', budget: 'finance', reports: 'flock.read', farm: 'flock.read', market: 'sales', weather: 'flock.read', tasks: 'flock.read', task: 'flock.read', documents: 'flock.read', document: 'flock.read' }
function Screen({ first, rest: [a, b] }: { first: string; rest: string[] }) {
  const { t } = useApp()
  const can = useCan()
  const needs = NEEDS[first]
  if (needs && !can(needs)) return <Page title={t('app.name')}><Empty>{t('err.denied')}</Empty></Page>
  switch (first) {
    case '': return <Home />
    case 'log': return <Log batchId={a} />
    case 'flocks': return <Flocks />
    case 'flock': return <Flock id={a ?? ''} />
    case 'health': return <Health batchId={a} />
    case 'growth': return <Growth batchId={a} />
    case 'stock': return a ? <StockItem id={a} /> : <Stock />
    case 'sales': return <Sales />
    case 'sale': return a === 'new' ? <NewSale batchId={b} /> : <SalePage id={a ?? ''} />
    case 'purchases': return <Purchases />
    case 'supplier': return <SupplierPage id={a ?? ''} />
    case 'order': return a === 'new' || a === 'edit' ? <OrderForm key={`${a}/${b}`} from={b} edit={a === 'edit'} /> : <OrderPage id={a ?? ''} />
    case 'tasks': return <Tasks />
    case 'task': return <TaskPage id={a ?? ''} />
    case 'documents': return <Documents />
    case 'document': return <DocumentPage id={a ?? ''} />
    case 'farm': return a === 'edit' && can('flock.manage') ? <ArrangeFarm /> : <Farm />
    case 'market': return a ? <PricePage id={a} /> : <Market />
    case 'weather': return <Weather />
    case 'finance': return <Finance />
    case 'budget': return <BudgetScreen tab={a} version={b} />
    case 'reports': return <Reports id={a} batchId={b} />
    case 'settings': return <Settings />
    case 'more': return <More />
    default: return <Page title={t('app.name')} back="/"><Empty>{t('err.not_found')}</Empty></Page>
  }
}
function More() {
  const { t } = useApp()
  const can = useCan()
  return <Page title={t('nav.more')}><Card><ul className="list">{NAV.filter((n) => !n.tab && (!n.needs || can(n.needs))).map((n) => <li key={n.path}><a className="item" href={`#${n.path}`}><strong>{t(n.label)}</strong><span className="end">›</span></a></li>)}</ul></Card>
    <Card title={t('nav.later')}><p className="hint">{t('later.note')}</p><ul className="list">{LATER.map((k) => <li key={k}><div className="item hint">{t(k)}</div></li>)}</ul></Card></Page>
}
