import { useState } from 'react'
import { go, read, useAction, useApp, useForm } from '../app-context'
import { Button, Card, Choice, Empty, ErrorLine, LinkButton, Note, NumField, Page, Select, TextField } from '../kit'
import { newId } from '../../data/db'
import { Attachments } from './Documents'
import { Speak } from './Speak'
import { saveDailyLog, type DailyLogInput } from '../../data/commands'
import { liveBirds, netBirds, netEggs, saleableEggs } from '../../domain/flock'
import { netStock, stockOnHand } from '../../domain/inventory'
import { formatInt, formatQty, fromMilli, toMilli } from '../../domain/units'
import { AppError } from '../../domain/errors'
import type { Heard } from '../../domain/spoken'
import { restrictionOn } from '../../domain/health'
import type { Batch } from '../../domain/schemas'

export function Log({ batchId }: { batchId?: string }) {
  const { t, data } = useApp()
  const active = data.batches.filter((b) => b.status === 'active').sort((a, b) => a.code.localeCompare(b.code))
  const chosen = active.find((b) => b.id === batchId) ?? (active.length === 1 ? active[0] : undefined)
  if (chosen) return <LogForm key={chosen.id} batch={chosen} />
  return <Page title={t('log.title')}><Card title={t('log.choose')}>
    {active.length === 0 ? <Empty action={<LinkButton to="/flocks">{t('nav.flocks')}</LinkButton>}>{t('log.no_active')}</Empty>
      : <ul className="list">{active.map((b) => <li key={b.id}><a className={`item g-${b.production_group}`} href={`#/log/${b.id}`}><span><strong><i className="dot" />{b.code}</strong><br /><span className="hint">{data.houses.find((h) => h.id === b.house_id)?.name}</span></span><span className="end">{formatInt(liveBirds(data.birds.filter((m) => m.batch_id === b.id)))} ›</span></a></li>)}</ul>}
  </Card></Page>
}

function LogForm({ batch }: { batch: Batch }) {
  const { t, data, actor, today, notify, role } = useApp()
  const { busy, error, run, setError } = useAction(t)
  const feeds = data.items.filter((i) => i.active && i.category === 'feed')
  // Start with whatever this flock was last fed, to save a choice.
  const lastFeed = data.stock.filter((m) => m.batch_id === batch.id && m.kind === 'issue' && feeds.some((f) => f.id === m.item_id)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  const line = () => ({ item: lastFeed?.item_id ?? feeds[0]?.id ?? '', qty: '', unit: lastFeed?.entered_unit === 'kg' ? 'kg' : lastFeed ? 'pack' : 'kg' })
  const [id] = useState(newId)
  const [review, setReview] = useState<DailyLogInput | null>(null)
  const [done, setDone] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [filled, setFilled] = useState(false)
  const { f, set, setAll } = useForm({ date: today, deaths: '', cause: '', culls: '', feeds: [line()], water: 'ok' as DailyLogInput['water'], litres: '', eggs: '', cracked: '', dirty: '', rejected: '', health: '', notes: '' })
  const birds = data.birds.filter((m) => m.batch_id === batch.id)
  const laysEggs = batch.production_group !== 'broiler'
  const stockOf = (itemId: string) => stockOnHand(data.stock.filter((m) => m.item_id === itemId))

  // Words only fill in this form. The review screen and the Save button stay in between.
  const fill = (h: Heard, note: string) => {
    const s = (n: number | undefined, old: string) => (n === undefined ? old : String(n))
    setAll((o) => ({ ...o, deaths: s(h.deaths, o.deaths), culls: s(h.culls, o.culls), eggs: s(h.eggs?.total, o.eggs), cracked: s(h.eggs?.cracked, o.cracked), dirty: s(h.eggs?.dirty, o.dirty), rejected: s(h.eggs?.rejected, o.rejected),
      feeds: h.feed ? o.feeds.map((x, i) => (i === 0 ? { ...x, qty: String(h.feed!.qty), unit: h.feed!.unit } : x)) : o.feeds, notes: [o.notes, note].filter(Boolean).join('\n') }))
    setFilled(true); setSpeaking(false)
  }
  const check = () => run(async () => {
    const lines = f.feeds.flatMap((x) => {
      const n = read.number(x.qty, t('log.feed'), 0)
      const item = feeds.find((i) => i.id === x.item)
      if (n === 0 || !item) return []
      const pack = x.unit === 'pack' && item.pack_size_milli
      return [{ itemId: item.id, quantityMilli: pack ? Math.round(n * item.pack_size_milli!) : toMilli(n), entered: x.qty.trim(), unit: pack ? item.pack_name : item.base_unit }]
    })
    const total = read.int(f.eggs, t('log.eggs_total'), 0)
    const eggs = { total, cracked: read.int(f.cracked, t('log.cracked'), 0), dirty: read.int(f.dirty, t('log.dirty'), 0), rejected: read.int(f.rejected, t('log.rejected'), 0) }
    if (saleableEggs(eggs) < 0) throw new AppError('invalid_field', { field: t('log.eggs_total') })
    const input: DailyLogInput = {
      id, batchId: batch.id, date: read.date(f.date, t('f.date')), deaths: read.int(f.deaths, t('log.deaths'), 0), suspectedCause: f.cause, culls: read.int(f.culls, t('log.culls'), 0),
      feeds: lines, water: f.water, waterLitres: read.optionalInt(f.litres, t('log.litres')), eggs: total > 0 ? eggs : null, observations: f.notes, healthNote: f.health,
    }
    const available = liveBirds(birds, input.date)
    if (input.deaths + input.culls > available) throw new AppError('negative_birds', { available: Math.max(0, available), date: input.date })
    setReview(input)
    window.scrollTo(0, 0)
  })

  if (done) return <Page title={t('log.done')}><Card><p>{batch.code}: {t('act.saved')}.</p><div className="row"><LinkButton to="/log" kind="primary">{t('log.another')}</LinkButton><LinkButton to={`/flock/${batch.id}`}>{t('flock.history')}</LinkButton><LinkButton to="/">{t('nav.home')}</LinkButton></div></Card><Attachments table="flock_batches" id={batch.id} /></Page>

  if (review) {
    const over = role === 'worker' ? [] : review.feeds.filter((x) => x.quantityMilli > stockOf(x.itemId))
    const nothing = !review.deaths && !review.culls && !review.feeds.length && !review.eggs
    return <Page title={t('log.review_title')}><Card title={`${batch.code} · ${review.date}`}>
      <dl className="money-lines">
        <div><dt>{t('log.deaths')}</dt><dd><strong>{formatInt(review.deaths)}</strong></dd></div>
        <div><dt>{t('log.culls')}</dt><dd>{formatInt(review.culls)}</dd></div>
        {review.feeds.map((x, i) => <div key={i}><dt>{feeds.find((i2) => i2.id === x.itemId)?.name}</dt><dd>{x.entered} {x.unit}{x.unit !== 'kg' && ` = ${formatQty(x.quantityMilli)} kg`}</dd></div>)}
        <div><dt>{t('log.water')}</dt><dd>{t(`water.${review.water}`)}{review.waterLitres !== null && `, ${formatInt(review.waterLitres)} l`}</dd></div>
        {review.eggs && <div><dt>{t('log.eggs')}</dt><dd>{formatInt(review.eggs.total)}</dd></div>}
        <div className="sum"><dt>{t('log.after')}</dt><dd>{formatInt(liveBirds(birds) - review.deaths - review.culls)}</dd></div>
      </dl>
      {[review.healthNote, review.observations].filter(Boolean).map((n) => <p key={n}>{n}</p>)}
      {nothing && <Note>{t('log.nothing')}</Note>}
      {over.map((x) => <Note key={x.itemId} tone="warn">{t('log.over_stock', { item: feeds.find((i) => i.id === x.itemId)?.name ?? '', n: `${formatQty(Math.max(0, stockOf(x.itemId)))} kg` })}</Note>)}
      <ErrorLine text={error} />
      <div className="foot"><Button onClick={() => { setReview(null); setError(null) }}>{t('act.edit')}</Button><Button kind="primary" disabled={busy} onClick={() => void run(async () => { await saveDailyLog(actor, review); setDone(true); notify(t('act.saved')) })}>{busy ? t('act.saving') : t('act.save')}</Button></div>
    </Card></Page>
  }

  const sameDay = data.logs.some((l) => l.batch_id === batch.id && l.log_date === f.date)
  const feedSoFar = fromMilli(netStock(data.stock.filter((m) => m.batch_id === batch.id && feeds.some((x) => x.id === m.item_id)), ['issue'], f.date, f.date))
  const eggTotal = Number(f.eggs) || 0
  return <Page title={`${t('log.title')}: ${batch.code}`} back="/log">
    <form onSubmit={(e) => { e.preventDefault(); void check() }}>
      {sameDay && <Note>{t('log.already', { deaths: netBirds(birds, ['death'], f.date, f.date), feed: feedSoFar, eggs: netEggs(data.eggs.filter((e) => e.batch_id === batch.id), f.date, f.date).total })}</Note>}
      <div><Button onClick={() => setSpeaking(true)}>{t('sp.open')}</Button></div>
      {filled && <Note>{t('sp.filled')}</Note>}
      <Card>
        <TextField label={t('f.date')} type="date" value={f.date} max={today} onChange={set('date')} />
        <div className="two"><NumField stepper label={t('log.deaths')} value={f.deaths} onChange={set('deaths')} /><NumField stepper label={t('log.culls')} value={f.culls} onChange={set('culls')} /></div>
        {Number(f.deaths) > 0 && <TextField optional label={t('log.cause')} value={f.cause} onChange={set('cause')} />}
        <p className="hint">{t('log.sale_hint')}</p>
      </Card>
      <Card title={t('log.feed')}>
        {feeds.length === 0 ? <Empty>{t('f.none')}</Empty> : f.feeds.map((x, i) => {
          const item = feeds.find((y) => y.id === x.item)
          const change = (patch: Partial<typeof x>) => set('feeds')(f.feeds.map((y, j) => (j === i ? { ...y, ...patch } : y)))
          return <div className="two" key={i}>
            <Select label={t('log.feed_type')} value={x.item} onChange={(v) => change({ item: v })} options={feeds.map((y) => [y.id, y.name] as const)} />
            <NumField decimal label={t('f.quantity')} value={x.qty} onChange={(v) => change({ qty: v })} />
            <Choice label={t('f.unit')} value={x.unit} onChange={(v) => change({ unit: v })} options={[['kg', 'kg'], ...(item?.pack_size_milli ? [['pack', `${item.pack_name} (${formatQty(item.pack_size_milli)} kg)`] as const] : [])]} />
          </div>
        })}
        {feeds.length > 1 && f.feeds.length < 3 && <div><Button kind="quiet" onClick={() => set('feeds')([...f.feeds, line()])}>+ {t('log.add_feed')}</Button></div>}
      </Card>
      {laysEggs && <Card title={t('log.eggs')}>
        {restrictionOn(batch.id, 'egg', f.date, data) && <Note tone="warn">{t('hl.keep_apart')}</Note>}
        <NumField label={t('log.eggs_total')} value={f.eggs} onChange={set('eggs')} />
        {eggTotal > 0 && <><div className="two"><NumField label={t('log.cracked')} value={f.cracked} onChange={set('cracked')} /><NumField label={t('log.dirty')} value={f.dirty} onChange={set('dirty')} /><NumField label={t('log.rejected')} value={f.rejected} onChange={set('rejected')} /></div>
          <p className="hint">{t('log.saleable', { n: formatInt(Math.max(0, saleableEggs({ total: eggTotal, cracked: Number(f.cracked) || 0, dirty: Number(f.dirty) || 0, rejected: Number(f.rejected) || 0 }))) })}</p></>}
      </Card>}
      <Card>
        <Choice label={t('log.water')} value={f.water} onChange={set('water')} options={(['ok', 'low', 'problem', 'not_checked'] as const).map((w) => [w, t(`water.${w}`)] as const)} />
        <details><summary>{t('log.more')}</summary><div className="stack">
          <NumField optional label={t('log.litres')} value={f.litres} onChange={set('litres')} />
          <TextField multiline optional label={t('log.health')} hint={t('log.health_help')} value={f.health} onChange={set('health')} />
          <TextField multiline optional label={t('log.observations')} value={f.notes} onChange={set('notes')} />
        </div></details>
      </Card>
      <ErrorLine text={error} />
      <Button type="submit" kind="primary" wide disabled={busy}>{t('log.review')}</Button>
      <Button kind="quiet" onClick={() => go('/log')}>{t('act.cancel')}</Button>
    </form>
    {speaking && <Speak eggs={laysEggs} pack={feeds.find((i) => i.id === f.feeds[0]?.item)?.pack_size_milli ? feeds.find((i) => i.id === f.feeds[0]?.item)!.pack_name || t('sp.bags') : null} feedName={feeds.find((i) => i.id === f.feeds[0]?.item)?.name ?? null} onUse={fill} onClose={() => setSpeaking(false)} />}
  </Page>
}
