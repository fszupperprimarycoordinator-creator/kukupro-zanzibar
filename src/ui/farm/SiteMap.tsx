import { useRef } from 'react'
import type { SiteItem, SiteModel } from './model'

const SIGN = { urgent: '!', attention: '!', ok: '', none: '' } as const
/** Up to two short lines, so neighbours do not run into each other. */
function wrap(name: string): string[] {
  const lines: string[] = ['']
  for (const word of name.split(' ')) { const last = lines.at(-1)!; if (!last) lines[lines.length - 1] = word; else if (last.length + word.length < 13) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word) }
  return [lines[0]!, lines.slice(1).join(' ')].filter(Boolean).map((l) => (l.length > 14 ? `${l.slice(0, 13)}…` : l))
}
/** The plan from above. The list under it holds the same facts as text, so for screen readers this is one picture. */
export function SiteMap(p: { model: SiteModel; selected: string | null; onSelect: (id: string) => void; label: string; onMove?: (id: string, x: number, y: number) => void }) {
  const { width: W, depth: D, items } = p.model
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null)
  const pad = Math.max(W, D) * 0.03, unit = Math.max(W, D) / 100
  const point = (e: { clientX: number; clientY: number }) => { const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse()); return [q.x, q.y] as const }
  const flat = (i: SiteItem) => (i.kind === 'path' ? 0 : i.kind === 'house' ? 2 : 1)
  return <svg ref={svg} className={`site${p.onMove ? ' moving' : ''}`} role="img" aria-label={p.label} viewBox={`${-W / 2 - pad} ${-D / 2 - pad} ${W + pad * 2} ${D + pad * 2}`}
    onPointerMove={(e) => { if (!drag.current) return; const [x, y] = point(e); const { id, dx, dy } = drag.current; p.onMove!(id, Math.round((x - dx) / 50) * 50, Math.round((y - dy) / 50) * 50) }}
    onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
    <rect x={-W / 2} y={-D / 2} width={W} height={D} className="plot" strokeWidth={unit * 0.6} strokeDasharray={`${unit * 2} ${unit}`} />
    {[...items].sort((a, b) => flat(a) - flat(b)).map((i) => {
      const on = i.id === p.selected
      return <g key={i.id} data-id={i.id} transform={`translate(${i.x} ${i.y})`} className={`thing ${i.kind} ${i.state}${on ? ' on' : ''}`} onClick={() => p.onSelect(i.id)}
        onPointerDown={(e) => { if (!p.onMove) return; p.onSelect(i.id); svg.current!.setPointerCapture(e.pointerId); const [x, y] = point(e); drag.current = { id: i.id, dx: x - i.x, dy: y - i.y } }}>
        {/* A finger needs more room than a small gate gives. */}
        <circle r={Math.max(unit * 4, Math.min(i.width, i.depth) / 2)} fill="transparent" />
        {i.kind === 'tree' ? <circle r={i.width / 2} fill="#6d9a55" /> : <rect transform={`rotate(${i.turn})`} x={-i.width / 2} y={-i.depth / 2} width={i.width} height={i.depth} fill={i.color} strokeWidth={unit * (on || i.state === 'urgent' || i.state === 'attention' ? 1.1 : 0.3)} />}
        {i.kind === 'house' && <text fontSize={unit * 3.7}>{[...wrap(i.title), i.short[0]].map((line, n, all) => <tspan key={n} x="0" y={unit * (n - (all.length - 1) / 2) * 4 + unit * 1.3}>{n === 0 && SIGN[i.state] && '⚠ '}{line}</tspan>)}</text>}
        {i.kind !== 'house' && on && <text y={-i.depth / 2 - unit * 1.5} fontSize={unit * 3.4}>{i.title}</text>}
      </g>
    })}
  </svg>
}
