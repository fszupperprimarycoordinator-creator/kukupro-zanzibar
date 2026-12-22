import { useApp, useCan } from '../app-context'
import { Badge, Card, Empty, LinkButton, Page, Stat } from '../kit'
import { attentionItems } from '../../domain/attention'
import { ageInDays, liveBirds, netBirds, netEggs } from '../../domain/flock'
import { stockOnHand } from '../../domain/inventory'
import { cashFlow } from '../../domain/finance'
import { formatInt, formatQty } from '../../domain/units'
import { openTasks } from '../../domain/tasks'
import { monthStart } from '../../domain/dates'
import { useDate } from '../kit'

export function Home() {
  const { t, data: d, today } = useApp()
  const can = useCan()
  const date = useDate()
  const active = d.batches.filter((b) => b.status === 'active')
  const activeIds = new Set(active.map((b) => b.id))
  const feed = d.items.filter((i) => i.category === 'feed').reduce((a, i) => a + Math.max(0, stockOnHand(d.stock.filter((m) => m.item_id === i.id))), 0)
  const sold = d.sales.filter((s) => s.status === 'final' && s.sale_date === today).reduce((a, s) => a + s.total_tzs, 0)
  const alerts = attentionItems({ ...d, items: can('stock.read') ? d.items : [] }, today)
  return <Page title={t('nav.home')} actions={can('log.write') && active.length > 0 ? <LinkButton to="/log" kind="primary">{t('home.log_now')}</LinkButton> : undefined}>
    <section className="houses" aria-label={t('home.houses')}>
      {d.houses.filter((h) => h.active).sort((a, b) => a.name.localeCompare(b.name)).map((h) => {
        const inHouse = d.batches.filter((b) => b.house_id === h.id && (b.status === 'active' || b.status === 'planned')).sort((a, b) => a.status.localeCompare(b.status))
        const b = inHouse[0]
        const rows = d.birds.filter((m) => inHouse.some((x) => x.id === m.batch_id && x.status === 'active'))
        const age = b ? ageInDays(b, today) : null
        const deaths = netBirds(rows, ['death'], today, today)
        const logged = b && d.logs.some((l) => l.batch_id === b.id && l.log_date === today)
        return <a key={h.id} className={`house g-${h.production_group}`} href={b ? `#/flock/${b.id}` : '#/flocks'}><div>
          <strong>{h.name}</strong><span className="hint">{b ? b.code : t('home.empty_house')}{b?.status === 'active' && age !== null ? ` · ${t('home.days', { n: age })}` : ''}</span>
          <span className="n">{b?.status === 'active' ? formatInt(liveBirds(rows)) : '–'}</span>
          <span className="hint">{b?.status === 'active' ? t('home.live') : b ? t('home.awaiting') : ''}</span>
          {b?.status === 'active' && <span>{deaths > 0 ? <Badge tone="warn">{t('home.deaths_n', { n: deaths })}</Badge> : <Badge tone={logged ? 'good' : 'plain'}>{t(logged ? 'home.logged' : 'home.not_logged')}</Badge>}</span>}
        </div></a>
      })}
    </section>
    <dl className="stats">
      <Stat label={t('home.live')} value={formatInt(liveBirds(d.birds.filter((m) => activeIds.has(m.batch_id))))} />
      <Stat label={t('home.deaths')} value={formatInt(netBirds(d.birds, ['death'], today, today))} />
      <Stat label={t('home.eggs')} value={formatInt(netEggs(d.eggs, today, today).total)} />
      <Stat label={t('home.tasks')} value={formatInt(openTasks(d.tasks, d.taskEvents).filter((x) => x.due && x.due <= today).length)} />
      {can('stock.read') && <Stat label={t('home.feed')} value={`${formatQty(feed, 0)} kg`} />}
      {can('sales') && <Stat label={t('home.sales')} value={formatInt(sold)} sub="TZS" />}
      {can('finance') && <Stat label={t('home.cash')} value={formatInt(cashFlow(d, monthStart(today), today).net)} sub="TZS" />}
    </dl>
    <Card title={t('home.attention')}>
      {alerts.length === 0 ? <Empty>{t('home.all_clear')}</Empty> : <ul className="list">{alerts.map((a) => {
        const { amount, date: day, use, n } = a.values
        const values = { ...a.values, ...(amount !== undefined && { amount: formatInt(Number(amount)) }), ...(day && { date: date(String(day)) }), ...(n !== undefined && { n: formatInt(Number(n)) }), ...(use && { use: t(`hl.use.${use as 'meat'}`) }), subject: a.subject }
        return <li key={a.id}><a className="item" href={`#${a.link}`}><span className={`alert ${a.severity}`}><strong>{t(`at.${a.kind}`, values)}</strong><br /><span className="hint">{t(`at.${a.kind}.do`, values)}{a.advice && a.kind !== 'mortality' && ` ${t('at.ask_vet')}`}</span></span><span className="end"><Badge tone={a.severity === 'urgent' ? 'bad' : a.severity === 'attention' ? 'warn' : 'plain'}>{t(`sev.${a.severity}`)}</Badge></span></a></li>
      })}</ul>}
    </Card>
  </Page>
}
