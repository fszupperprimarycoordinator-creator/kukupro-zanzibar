import { useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useApp } from '../app-context'
import { Button, Check, ErrorLine, Note, Sheet, TextField } from '../kit'
import { speechOffered, useSpeech } from '../speech'
import { db, kvGet, kvSet } from '../../data/db'
import { readSentence, type Heard } from '../../domain/spoken'
import { formatInt } from '../../domain/units'

const online = { subscribe: (f: () => void) => { window.addEventListener('online', f); window.addEventListener('offline', f); return () => { window.removeEventListener('online', f); window.removeEventListener('offline', f) } }, get: () => navigator.onLine }

/** A sentence, spoken or typed, that fills in the daily log. It never saves. `pack` is null when this feed is not counted in bags. */
export function Speak({ eggs, pack, feedName, onUse, onClose }: { eggs: boolean; pack: string | null; feedName: string | null; onUse: (h: Heard, note: string) => void; onClose: () => void }) {
  const { t, lang, actor } = useApp()
  const [text, setText] = useState('')
  const [keep, setKeep] = useState(true)
  const connected = useSyncExternalStore(online.subscribe, online.get)
  const key = `voice:${actor.userId}`
  const agreed = useLiveQuery(() => kvGet<boolean>(key).then((v) => v === true), [key])
  const speech = useSpeech(lang, (said) => setText((old) => [old.trim(), said].filter(Boolean).join(', ')))

  const raw = readSentence(text, lang), unused = [...raw.unused]
  const h: Heard = { ...raw, unused }
  if (h.eggs && !eggs) { unused.push(t('log.eggs')); delete h.eggs }
  if (h.feed && (!feedName || (h.feed.unit === 'pack' && !pack))) { unused.push(`${h.feed.qty} ${h.feed.unit === 'kg' ? 'kg' : t('sp.bags')}`); delete h.feed }
  const lines: [string, string][] = []
  const add = (label: string, n: number | undefined, more = '') => { if (n !== undefined) lines.push([label, formatInt(n) + more]) }
  add(t('log.deaths'), h.deaths); add(t('log.culls'), h.culls)
  add(`${t('log.eggs')}: ${t('log.eggs_total')}`, h.eggs?.total, h.eggs?.trays !== undefined ? ` (${t('sp.trays', { n: h.eggs.trays })})` : '')
  add(`${t('log.eggs')}: ${t('log.cracked')}`, h.eggs?.cracked); add(`${t('log.eggs')}: ${t('log.dirty')}`, h.eggs?.dirty); add(`${t('log.eggs')}: ${t('log.rejected')}`, h.eggs?.rejected)
  if (h.feed) lines.push([feedName!, `${h.feed.qty} ${h.feed.unit === 'kg' ? 'kg' : pack}`])
  const note = keep ? text.trim() : ''

  return <Sheet title={t('sp.title')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); if (!speech.listening && text.trim()) onUse(h, note) }}>
    {!speechOffered() ? <Note>{t('sp.unsupported')}</Note> : agreed === false ? <Note>{t('sp.consent')}<br /><Button onClick={() => void kvSet(key, true)}>{t('sp.agree')}</Button></Note>
      : agreed && (!connected ? <Note>{t('sp.offline')}</Note> : <div>{speech.listening ? <Button kind="primary" onClick={speech.stop}>{t('sp.stop')}</Button> : <Button kind="primary" onClick={speech.start}>{t('sp.start')}</Button>}</div>)}
    <p role="status" className="hint">{speech.listening && (speech.heard || t('sp.listening'))}</p>
    <ErrorLine text={speech.problem && t(speech.problem)} />
    <TextField multiline label={t('sp.sentence')} hint={t('sp.example')} value={text} onChange={setText} />
    {text.trim() && <section aria-live="polite"><h3>{t('sp.understood')}</h3>
      {lines.length ? <dl className="money-lines">{lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd><strong>{v}</strong></dd></div>)}</dl> : <p className="hint">{t(h.unclear ? 'sp.unclear' : 'sp.nothing')}</p>}
      {!h.unclear && unused.length > 0 && <Note tone="warn">{t('sp.unused', { list: unused.join('; ') })}</Note>}
      {h.otherDay && <Note tone="warn">{t('sp.other_day')}</Note>}
      {h.water && <Note tone="warn">{t('sp.water')}</Note>}
    </section>}
    <Check label={t('sp.keep')} value={keep} onChange={setKeep} />
    <div className="foot"><Button onClick={onClose}>{t('act.cancel')}</Button><Button type="submit" kind="primary" disabled={speech.listening || !text.trim() || (!lines.length && !note)}>{t('sp.use')}</Button></div>
    {agreed && <div><Button kind="quiet" onClick={() => void db.kv.delete(key)}>{t('sp.off')}</Button></div>}
  </form></Sheet>
}
