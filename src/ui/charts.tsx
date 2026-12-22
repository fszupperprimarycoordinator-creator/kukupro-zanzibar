import { useState } from 'react'
import { useApp } from './app-context'
import { formatInt } from '../domain/units'
import { daysBetween, formatDate } from '../domain/dates'

const compact = (n: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
/** A clean axis maximum at or above the data. */
export function niceMax(v: number): number {
  if (v <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!
}
const W = 340, H = 150, L = 38, B = 20, T = 10, R = 8

export function CountLine({ points, label }: { points: { date: string; value: number }[]; label: string }) {
  const { lang } = useApp()
  const [at, setAt] = useState<number | null>(null)
  const max = niceMax(Math.max(...points.map((p) => p.value)))
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, points.length - 1)
  const y = (v: number) => T + (1 - v / max) * (H - T - B)
  const i = at ?? points.length - 1
  const p = points[i]!
  const move = (clientX: number, box: DOMRect) => setAt(Math.min(points.length - 1, Math.max(0, Math.round((((clientX - box.left) / box.width) * W - L) / ((W - L - R) / Math.max(1, points.length - 1))))))
  return <figure className="chart"><figcaption>{label} <span className="hint" aria-live="off">{formatDate(p.date, lang)}: <strong>{formatInt(p.value)}</strong></span></figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${formatInt(points[0]!.value)} – ${formatInt(points.at(-1)!.value)}`} onPointerMove={(e) => move(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setAt(null)}>
      {[0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 5} y={y(v) + 3.5} textAnchor="end">{compact(v)}</text></g>)}
      <polyline points={points.map((q, k) => `${x(k)},${y(q.value)}`).join(' ')} fill="none" stroke="var(--turquoise)" strokeWidth="2" strokeLinejoin="round" />
      {at !== null && <line x1={x(i)} x2={x(i)} y1={T} y2={H - B} className="cross" />}
      <circle cx={x(i)} cy={y(p.value)} r="4" fill="var(--turquoise)" stroke="var(--paper)" strokeWidth="2" />
      <text x={L} y={H - 5}>{formatDate(points[0]!.date, lang)}</text><text x={W - R} y={H - 5} textAnchor="end">{formatDate(points.at(-1)!.date, lang)}</text>
    </svg></figure>
}

export function MonthBars({ months, labels }: { months: { revenue: number; costs: number }[]; labels: { revenue: string; costs: string; title: string; month: (n: number) => string } }) {
  const [at, setAt] = useState<number | null>(null)
  const max = niceMax(Math.max(...months.flatMap((m) => [m.revenue, m.costs])))
  const slot = (W - L - R) / 12
  const h = (v: number) => (v / max) * (H - T - B)
  const bar = (x: number, v: number, fill: string) => { const k = h(v), r = Math.min(3, k); return v > 0 && <path d={`M${x},${H - B}v${-(k - r)}q0,${-r} ${r},${-r}h${8 - 2 * r}q${r},0 ${r},${r}v${k - r}z`} fill={fill} /> }
  return <figure className="chart"><figcaption>{labels.title}<span className="legend"><i style={{ background: 'var(--turquoise)' }} />{labels.revenue}<i style={{ background: 'var(--spice)' }} />{labels.costs}</span></figcaption>
    <p className="hint">{at === null ? 'TZS' : `${labels.month(at + 1)}: ${labels.revenue} ${formatInt(months[at]!.revenue)} · ${labels.costs} ${formatInt(months[at]!.costs)}`}</p>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={labels.title} onPointerLeave={() => setAt(null)}>
      {[0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W - R} y1={H - B - h(v)} y2={H - B - h(v)} className="grid" /><text x={L - 5} y={H - B - h(v) + 3.5} textAnchor="end">{compact(v)}</text></g>)}
      {months.map((m, i) => <g key={i} onPointerEnter={() => setAt(i)} opacity={at === null || at === i ? 1 : 0.45}><rect x={L + i * slot} y={T} width={slot} height={H - T} fill="transparent" />{bar(L + i * slot + slot / 2 - 9, m.revenue, 'var(--turquoise)')}{bar(L + i * slot + slot / 2 + 1, m.costs, 'var(--spice)')}<text x={L + i * slot + slot / 2} y={H - 5} textAnchor="middle">{i + 1}</text></g>)}
    </svg></figure>
}

/** Average weight at each weighing over the farm's own target range. The table beside it holds the same figures. */
export function GrowthLine({ points, target, labels }: { points: { day: number; grams: number; date: string }[]; target: { day: number; low: number; high: number }[]; labels: { title: string; weighed: string; target: string; day: (n: number) => string; kg: (g: number) => string } }) {
  const [at, setAt] = useState<number | null>(null)
  const all = [...points.map((p) => p.day), ...target.map((p) => p.day)]
  const from = Math.min(...all), to = Math.max(...all)
  const max = niceMax(Math.max(...points.map((p) => p.grams), ...target.map((p) => p.high)) / 1000)
  const x = (d: number) => L + ((d - from) * (W - L - R)) / Math.max(1, to - from)
  const y = (g: number) => T + (1 - g / 1000 / max) * (H - T - B)
  const p = points[at ?? points.length - 1]!
  const move = (clientX: number, box: DOMRect) => { const px = ((clientX - box.left) / box.width) * W; setAt(points.reduce((best, q, i) => (Math.abs(x(q.day) - px) < Math.abs(x(points[best]!.day) - px) ? i : best), 0)) }
  return <figure className="chart"><figcaption>{labels.title}<span className="legend"><i style={{ background: 'var(--turquoise)' }} />{labels.weighed}{target.length > 1 && <><i style={{ background: '#c9d2cf' }} />{labels.target}</>}</span></figcaption>
    <p className="hint">{labels.day(p.day)}: <strong>{labels.kg(p.grams)}</strong></p>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${labels.title}: ${labels.kg(points[0]!.grams)} – ${labels.kg(points.at(-1)!.grams)}`} onPointerMove={(e) => move(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setAt(null)}>
      {target.length > 1 && <polygon points={[...target.map((q) => `${x(q.day)},${y(q.high)}`), ...[...target].reverse().map((q) => `${x(q.day)},${y(q.low)}`)].join(' ')} fill="#c9d2cf" />}
      {[0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v * 1000)} y2={y(v * 1000)} className="grid" /><text x={L - 5} y={y(v * 1000) + 3.5} textAnchor="end">{v}</text></g>)}
      <polyline points={points.map((q) => `${x(q.day)},${y(q.grams)}`).join(' ')} fill="none" stroke="var(--turquoise)" strokeWidth="2" strokeLinejoin="round" />
      {points.map((q) => <circle key={q.day} cx={x(q.day)} cy={y(q.grams)} r={q === p ? 5 : 4} fill="var(--turquoise)" stroke="var(--paper)" strokeWidth="2" />)}
      <text x={L} y={H - 5}>{labels.day(from)}</text><text x={W - R} y={H - 5} textAnchor="end">{labels.day(to)}</text>
    </svg></figure>
}

/** Cash added up month by month: the plan for the whole year, and what really happened so far. The table beside it holds the figures. */
export function CashLines({ months, labels }: { months: { planTotal: number; actualTotal: number | null; n: number }[]; labels: { title: string; plan: string; actual: string; month: (n: number) => string } }) {
  const [at, setAt] = useState<number | null>(null)
  const real = months.filter((m) => m.actualTotal !== null)
  const values = months.flatMap((m) => [m.planTotal, m.actualTotal ?? 0])
  const high = Math.max(...values, 0), low = Math.min(...values, 0)
  const top = high > 0 ? niceMax(high) : 0, bottom = low < 0 ? -niceMax(-low) : 0
  const x = (i: number) => L + ((i + 0.5) * (W - L - R)) / months.length
  const y = (v: number) => T + ((top - v) / (top - bottom || 1)) * (H - T - B)
  const p = months[at ?? Math.max(0, real.length - 1)]!
  const line = (rows: { i: number; v: number }[]) => rows.map((q) => `${x(q.i)},${y(q.v)}`).join(' ')
  return <figure className="chart"><figcaption>{labels.title}<span className="legend"><i style={{ background: '#7d8b88' }} />{labels.plan}<i style={{ background: 'var(--turquoise)' }} />{labels.actual}</span></figcaption>
    <p className="hint">{labels.month(p.n)}: {labels.plan} {formatInt(p.planTotal)}{p.actualTotal !== null && <> · <strong>{labels.actual} {formatInt(p.actualTotal)}</strong></>}</p>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${labels.title}. ${labels.month(p.n)}: ${labels.plan} ${formatInt(p.planTotal)}${p.actualTotal === null ? '' : `, ${labels.actual} ${formatInt(p.actualTotal)}`}`} onPointerLeave={() => setAt(null)}
      onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); setAt(Math.min(months.length - 1, Math.max(0, Math.floor((((e.clientX - box.left) / box.width) * W - L) / ((W - L - R) / months.length))))) }}>
      {[...new Set([top, 0, bottom])].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 5} y={y(v) + 3.5} textAnchor="end">{compact(v)}</text></g>)}
      <polyline points={line(months.map((m, i) => ({ i, v: m.planTotal })))} fill="none" stroke="#7d8b88" strokeWidth="2" strokeDasharray="5 4" />
      <polyline points={line(real.map((m, i) => ({ i, v: m.actualTotal! })))} fill="none" stroke="var(--turquoise)" strokeWidth="2" strokeLinejoin="round" />
      {real.map((m, i) => <circle key={m.n} cx={x(i)} cy={y(m.actualTotal!)} r={m === p ? 5 : 4} fill="var(--turquoise)" stroke="var(--paper)" strokeWidth="2" />)}
      <text x={L} y={H - 5}>{labels.month(1)}</text><text x={W - R} y={H - 5} textAnchor="end">{labels.month(12)}</text>
    </svg></figure>
}

/** The middle price on each day somebody looked. Dots are days with a price; the line only joins them. The list below holds every figure. */
export function PriceLine({ points, label }: { points: { date: string; value: number }[]; label: string }) {
  const { lang } = useApp()
  const [at, setAt] = useState<number | null>(null)
  const max = niceMax(Math.max(...points.map((p) => p.value)))
  const first = points[0]!, last = points.at(-1)!, span = Math.max(1, daysBetween(first.date, last.date))
  const x = (d: string) => L + 4 + (daysBetween(first.date, d) * (W - L - R - 8)) / span
  const y = (v: number) => T + (1 - v / max) * (H - T - B)
  const p = points[at ?? points.length - 1]!
  return <figure className="chart"><figcaption>{label} <span className="hint">{formatDate(p.date, lang)}: <strong>{formatInt(p.value)}</strong></span></figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${formatDate(first.date, lang)} ${formatInt(first.value)}, ${formatDate(last.date, lang)} ${formatInt(last.value)}`} onPointerLeave={() => setAt(null)}
      onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * W; setAt(points.reduce((best, q, i) => (Math.abs(x(q.date) - px) < Math.abs(x(points[best]!.date) - px) ? i : best), 0)) }}>
      {[0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 5} y={y(v) + 3.5} textAnchor="end">{compact(v)}</text></g>)}
      <polyline points={points.map((q) => `${x(q.date)},${y(q.value)}`).join(' ')} fill="none" stroke="var(--turquoise)" strokeWidth="2" strokeLinejoin="round" />
      {points.map((q) => <circle key={q.date} cx={x(q.date)} cy={y(q.value)} r={q === p ? 5 : 4} fill="var(--turquoise)" stroke="var(--paper)" strokeWidth="2" />)}
      <text x={L} y={H - 5}>{formatDate(first.date, lang)}</text><text x={W - R} y={H - 5} textAnchor="end">{formatDate(last.date, lang)}</text>
    </svg></figure>
}
