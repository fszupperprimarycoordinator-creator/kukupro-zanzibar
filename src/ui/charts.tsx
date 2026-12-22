import { useState } from 'react'
import { useApp } from './app-context'
import { formatInt } from '../domain/units'
import { formatDate } from '../domain/dates'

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
