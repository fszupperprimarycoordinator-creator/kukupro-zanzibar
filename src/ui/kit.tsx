import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useApp, useLang, type Key } from './app-context'
import { formatDate } from '../domain/dates'

export function Button(p: { children: ReactNode; onClick?: () => void; kind?: 'primary' | 'plain' | 'quiet' | 'danger'; type?: 'button' | 'submit'; disabled?: boolean; wide?: boolean; label?: string }) {
  return <button type={p.type ?? 'button'} className={`btn ${p.kind ?? 'plain'}${p.wide ? ' wide' : ''}`} onClick={p.onClick} disabled={p.disabled} aria-label={p.label}>{p.children}</button>
}
export function LinkButton(p: { to: string; children: ReactNode; kind?: 'primary' | 'plain' | 'quiet'; wide?: boolean }) {
  return <a className={`btn ${p.kind ?? 'plain'}${p.wide ? ' wide' : ''}`} href={`#${p.to}`}>{p.children}</a>
}
interface FieldProps { label: string; hint?: string; optional?: boolean }
function Frame({ label, hint, optional, id, children }: FieldProps & { id: string; children: ReactNode }) {
  const { t } = useLang()
  return <div className="field"><label htmlFor={id}>{label}{optional && <span className="opt"> ({t('f.optional')})</span>}</label>{children}{hint && <p className="hint" id={`${id}-h`}>{hint}</p>}</div>
}
export function TextField(p: FieldProps & { value: string; onChange: (v: string) => void; type?: 'text' | 'tel' | 'date' | 'time'; max?: string; multiline?: boolean; autoComplete?: string }) {
  const id = useId()
  const common = { id, value: p.value, 'aria-describedby': p.hint ? `${id}-h` : undefined }
  return <Frame {...p} id={id}>{p.multiline
    ? <textarea {...common} rows={3} onChange={(e) => p.onChange(e.target.value)} />
    : <input {...common} type={p.type ?? 'text'} max={p.max} autoComplete={p.autoComplete ?? 'off'} onChange={(e) => p.onChange(e.target.value)} />}</Frame>
}
export function NumField(p: FieldProps & { value: string; onChange: (v: string) => void; decimal?: boolean; stepper?: boolean }) {
  const id = useId()
  const { t } = useLang()
  const step = (by: number) => p.onChange(String(Math.max(0, (Number(p.value.replaceAll(',', '')) || 0) + by)))
  const input = <input id={id} value={p.value} inputMode={p.decimal ? 'decimal' : 'numeric'} autoComplete="off" placeholder="0" aria-describedby={p.hint ? `${id}-h` : undefined} onChange={(e) => p.onChange(e.target.value)} onFocus={(e) => e.target.select()} />
  return <Frame {...p} id={id}>{p.stepper
    ? <div className="stepper"><button type="button" onClick={() => step(-1)} aria-label={`${p.label} −1`}>−</button>{input}<button type="button" onClick={() => step(1)} aria-label={`${p.label} +1, ${t('act.add')}`}>+</button></div>
    : input}</Frame>
}
export function Select<T extends string>(p: FieldProps & { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  const id = useId()
  return <Frame {...p} id={id}><select id={id} value={p.value} onChange={(e) => p.onChange(e.target.value as T)}>{p.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Frame>
}
export function Choice<T extends string>(p: { label: string; value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  const name = useId()
  return <fieldset className="choice"><legend>{p.label}</legend><div>{p.options.map(([v, l]) => <label key={v} className={v === p.value ? 'on' : ''}><input type="radio" name={name} checked={v === p.value} onChange={() => p.onChange(v)} />{l}</label>)}</div></fieldset>
}
export function Check(p: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={p.value} onChange={(e) => p.onChange(e.target.checked)} /><span>{p.label}</span></label>
}
export const ErrorLine = ({ text }: { text: string | null }) => (text ? <p className="error" role="alert">{text}</p> : null)
export const Note = ({ children, tone }: { children: ReactNode; tone?: 'warn' }) => <p className={`note${tone ? ` ${tone}` : ''}`}>{children}</p>
export const Badge = ({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'good' | 'warn' | 'bad' }) => <span className={`badge ${tone}`}>{children}</span>
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="empty"><p>{children}</p>{action}</div>
let opened = false
export function Page(p: { title: string; back?: string; actions?: ReactNode; children: ReactNode }) {
  const { t } = useLang()
  const heading = useRef<HTMLHeadingElement>(null)
  // Screen readers and keyboards start at the new page, as after a normal page load.
  // Announce a new screen, but leave the first one alone so Tab starts at the skip link.
  useEffect(() => { if (opened) heading.current?.focus({ preventScroll: true }); opened = true; window.scrollTo(0, 0) }, [p.title])
  return <><header className="page-head">{p.back && <a className="back" href={`#${p.back}`}>‹ {t('nav.back')}</a>}<div><h1 ref={heading} tabIndex={-1}>{p.title}</h1>{p.actions && <div className="row">{p.actions}</div>}</div></header>{p.children}</>
}
export const Card = ({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) => <section className="card">{(title || actions) && <div className="card-head">{title && <h2>{title}</h2>}{actions}</div>}{children}</section>
export const Stat = ({ label, value, sub, help }: { label: string; value: ReactNode; sub?: ReactNode; help?: string }) => <div className="stat"><dt>{label}</dt><dd>{value}</dd>{sub && <dd className="sub">{sub}</dd>}{help && <dd className="hint">{help}</dd>}</div>

export function Sheet(p: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { t } = useLang()
  const id = useId()
  // Layout effect: close() must run while the dialog is still in the page, or focus does not return to the opener.
  useLayoutEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); p.onClose() }}><div className="sheet-head"><h2 id={id}>{p.title}</h2><button type="button" className="x" onClick={p.onClose} aria-label={t('act.close')}>×</button></div>{p.children}</dialog>
}
export function FormFoot(p: { onCancel: () => void; busy: boolean; error: string | null; label?: string; danger?: boolean }) {
  const { t } = useLang()
  return <><ErrorLine text={p.error} /><div className="foot"><Button onClick={p.onCancel}>{t('act.cancel')}</Button><Button type="submit" kind={p.danger ? 'danger' : 'primary'} disabled={p.busy}>{p.busy ? t('act.saving') : p.label ?? t('act.save')}</Button></div></>
}
/** One dialog for every correction: the original stays, a reason is required. */
export function CorrectSheet(p: { title: string; note: string; onSave: (reason: string) => Promise<unknown>; onClose: () => void; error: string | null; busy: boolean; label?: string }) {
  const { t } = useLang()
  const [reason, setReason] = useState('')
  return <Sheet title={p.title} onClose={p.onClose}><form onSubmit={(e) => { e.preventDefault(); void p.onSave(reason) }}><Note>{p.note}</Note><TextField label={t('f.reason')} value={reason} onChange={setReason} /><FormFoot onCancel={p.onClose} busy={p.busy} error={p.error} label={p.label ?? t('act.correct')} danger /></form></Sheet>
}
export function DataTable(p: { head: { title: string; num?: boolean }[]; rows: ReactNode[][]; foot?: ReactNode[]; label: string }) {
  // Dates and codes stay on one line; the table scrolls sideways instead.
  const c = (i: number, v?: ReactNode) => (p.head[i]?.num ? 'num' : typeof v === 'string' && v.length <= 14 ? 'short' : undefined)
  return <div className="table" tabIndex={0} role="region" aria-label={p.label}><table><thead><tr>{p.head.map((h, i) => <th key={i} className={c(i)} scope="col">{h.title}</th>)}</tr></thead><tbody>{p.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={c(j, v)}>{v}</td>)}</tr>)}</tbody>{p.foot && <tfoot><tr>{p.foot.map((v, j) => <td key={j} className={c(j, v)}>{v}</td>)}</tr></tfoot>}</table></div>
}
export const useDate = () => { const { lang } = useLang(); return (d: string | null | undefined) => formatDate(d, lang) }
export const opt = <T extends string>(values: readonly T[], label: (v: T) => string) => values.map((v) => [v, label(v)] as const)
export const useMethods = () => { const { t } = useApp(); return opt(['cash', 'mobile_money', 'bank', 'other'] as const, (m) => t(`method.${m}` as Key)) }
