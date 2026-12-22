import { addDays } from './dates'
import { liveBirds, netBirds } from './flock'
import { daysOfStock, stockOnHand } from './inventory'
import { saleBalance } from './finance'
import type { Batch, BirdMovement, DailyLog, Farm, InventoryItem, Payment, Sale, StockMovement } from './schemas'

export interface Attention {
  id: string
  severity: 'urgent' | 'attention' | 'info'
  kind: 'mortality' | 'log_missing' | 'reorder' | 'negative_stock' | 'overdue'
  subject: string
  link: string
  values: Record<string, string | number>
  advice: boolean
}
export const LOW_STOCK_DAYS = 5

/**
 * Items needing action today, recomputed from records each time, so an item
 * disappears once the cause is fixed and can never be duplicated.
 */
export function attentionItems(d: {
  farm: Farm; batches: Batch[]; logs: DailyLog[]; birds: BirdMovement[]; items: InventoryItem[]; stock: StockMovement[]
  sales: Sale[]; payments: Payment[]
}, on: string): Attention[] {
  const out: Attention[] = []
  for (const b of d.batches.filter((x) => x.status === 'active')) {
    const birds = d.birds.filter((m) => m.batch_id === b.id)
    const opening = liveBirds(birds, addDays(on, -1)) || netBirds(birds, ['placement'], on, on)
    const deaths = netBirds(birds, ['death'], on, on)
    const pct = opening > 0 ? (deaths / opening) * 100 : 0
    if (deaths > 0 && pct >= d.farm.mortality_alert_pct) {
      out.push({ id: `mortality:${b.id}`, severity: 'urgent', kind: 'mortality', subject: b.code, link: `/flock/${b.id}`, advice: true,
        values: { deaths, pct: pct.toFixed(1), limit: d.farm.mortality_alert_pct } })
    }
    if (liveBirds(birds, on) > 0 && !d.logs.some((l) => l.batch_id === b.id && l.log_date === on)) {
      out.push({ id: `log:${b.id}`, severity: 'info', kind: 'log_missing', subject: b.code, link: `/log/${b.id}`, advice: false, values: {} })
    }
  }
  for (const i of d.items.filter((x) => x.active)) {
    const moves = d.stock.filter((m) => m.item_id === i.id)
    const hand = stockOnHand(moves, on)
    const days = i.category === 'feed' ? daysOfStock(moves, on) : null
    if (hand < 0) out.push({ id: `neg:${i.id}`, severity: 'attention', kind: 'negative_stock', subject: i.name, link: `/stock/${i.id}`, advice: false, values: {} })
    else if ((i.reorder_level_milli > 0 && hand <= i.reorder_level_milli) || (days !== null && days <= LOW_STOCK_DAYS)) {
      out.push({ id: `reorder:${i.id}`, severity: 'attention', kind: 'reorder', subject: i.name, link: `/stock/${i.id}`, advice: false, values: { days: days ?? '-' } })
    }
  }
  for (const s of d.sales) {
    const balance = s.due_date && s.due_date < on ? saleBalance(s, d.payments) : 0
    if (balance > 0) out.push({ id: `due:${s.id}`, severity: 'attention', kind: 'overdue', subject: s.receipt_no, link: `/sale/${s.id}`, advice: false, values: { amount: balance, date: s.due_date! } })
  }
  const rank = { urgent: 0, attention: 1, info: 2 }
  return out.sort((x, y) => rank[x.severity] - rank[y.severity])
}
