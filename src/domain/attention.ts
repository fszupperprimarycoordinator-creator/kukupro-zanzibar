import { addDays } from './dates'
import { liveBirds, netBirds } from './flock'
import { daysOfStock, lotsOnHand, stockOnHand } from './inventory'
import { againstTarget, weighings, WEIGHT_ALERT_DAYS } from './growth'
import { heldByFlock, isEggItem, restrictionsOn, salesUnderWithdrawal } from './health'
import { depositUse, saleBalance } from './finance'
import { openTasks } from './tasks'
import { accounts, deliveryMismatch, orderState } from './purchasing'
import type { Batch, BirdMovement, DailyLog, Expense, Farm, FarmDocument, GrowthProfile, HealthEvent, HealthPlan, InventoryItem, Payment, PurchaseOrder, Sale, SaleItem, StockMovement, Supplier, Task, TaskEvent, Treatment, WeightSample } from './schemas'

export interface Attention {
  id: string
  severity: 'urgent' | 'attention' | 'info'
  kind: 'mortality' | 'log_missing' | 'reorder' | 'negative_stock' | 'overdue'
    | 'severe_signs' | 'withdrawal_days' | 'withdrawal_unknown' | 'withdrawal_never' | 'held_eggs' | 'held_eggs_gone' | 'sold_withdrawal' | 'health_due' | 'health_late' | 'expiring' | 'expired' | 'underweight' | 'bill_overdue' | 'order_late' | 'order_mismatch' | 'order_advance' | 'task_due' | 'task_late' | 'document_expiring' | 'document_expired'
  subject: string
  link: string
  values: Record<string, string | number>
  advice: boolean
}
export const LOW_STOCK_DAYS = 5
export const HEALTH_DUE_DAYS = 7
export const EXPIRY_WARNING_DAYS = 30
/** How long severe signs stay on the overview without a professional's entry. */
export const SEVERE_DAYS = 7

/**
 * Items needing action today, recomputed from records each time, so an item
 * disappears once the cause is fixed and can never be duplicated.
 */
export function attentionItems(d: {
  farm: Farm; batches: Batch[]; logs: DailyLog[]; birds: BirdMovement[]; items: InventoryItem[]; stock: StockMovement[]
  sales: Sale[]; saleItems: SaleItem[]; payments: Payment[]; treatments: Treatment[]; healthEvents: HealthEvent[]; plans: HealthPlan[]; weights: WeightSample[]; profiles: GrowthProfile[]
  suppliers: Supplier[]; orders: PurchaseOrder[]; expenses: Expense[]
  tasks: Task[]; taskEvents: TaskEvent[]; documents: FarmDocument[]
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
    const weighed = weighings(b.id, d.weights).at(-1)
    const profile = d.profiles.find((p) => p.id === b.growth_profile_id)
    const against = weighed && weighed.date > addDays(on, -WEIGHT_ALERT_DAYS) ? againstTarget(b, weighed, profile) : null
    if (against?.state === 'below') {
      // An unverified target is a hint, not a finding.
      out.push({ id: `weight:${b.id}`, severity: profile!.status === 'illustrative' ? 'info' : 'attention', kind: 'underweight', subject: b.code, link: `/growth/${b.id}`, advice: false, values: { kg: (weighed!.averageG / 1000).toFixed(2), low: (against.low / 1000).toFixed(2), name: profile!.name, date: weighed!.date } })
    }
    const events = d.healthEvents.filter((e) => e.batch_id === b.id && e.status === 'active')
    const severe = events.filter((e) => e.severity === 'severe' && e.kind === 'signs' && e.event_date > addDays(on, -SEVERE_DAYS)).sort((x, y) => y.event_date.localeCompare(x.event_date))[0]
    if (severe && !events.some((e) => e.kind === 'professional' && e.event_date >= severe.event_date)) {
      out.push({ id: `severe:${b.id}`, severity: 'urgent', kind: 'severe_signs', subject: b.code, link: `/health/${b.id}`, advice: true, values: { date: severe.event_date } })
    }
    for (const { use, restriction: r } of restrictionsOn(b, on, d)) {
      out.push({ id: `withdrawal:${use}:${b.id}`, severity: r.rule === 'never' ? 'info' : 'attention', kind: `withdrawal_${r.rule}`, subject: b.code, link: `/health/${b.id}`, advice: r.rule === 'unknown', values: { use, product: r.treatment.product, date: r.until ?? '' } })
    }
    for (const p of d.plans.filter((x) => x.batch_id === b.id && x.status === 'planned' && x.due_date <= addDays(on, HEALTH_DUE_DAYS))) {
      const late = p.due_date < on
      out.push({ id: `plan:${p.id}`, severity: late || p.due_date === on ? 'attention' : 'info', kind: late ? 'health_late' : 'health_due', subject: b.code, link: `/health/${b.id}`, advice: false, values: { title: p.title, date: p.due_date } })
    }
  }
  const eggs = d.items.find(isEggItem)
  if (eggs) {
    const held = heldByFlock(d)
    const missing = held.reduce((s, h) => s + h.milli, 0) - Math.max(0, stockOnHand(d.stock.filter((m) => m.item_id === eggs.id)))
    for (const h of held) out.push({ id: `held:${h.batchId}`, severity: 'attention', kind: missing > 0 ? 'held_eggs_gone' : 'held_eggs', subject: d.batches.find((b) => b.id === h.batchId)?.code ?? '', link: `/health/${h.batchId}`, advice: false, values: { n: Math.ceil(h.milli / 1000) } })
  }
  for (const s of salesUnderWithdrawal(d, addDays(on, -30))) {
    out.push({ id: `sold:${s.sale.id}`, severity: 'urgent', kind: 'sold_withdrawal', subject: s.sale.receipt_no, link: `/sale/${s.sale.id}`, advice: true, values: { product: s.restriction.treatment.product, flock: d.batches.find((b) => b.id === s.batchId)?.code ?? '' } })
  }
  for (const i of d.items.filter((x) => x.active)) {
    const moves = d.stock.filter((m) => m.item_id === i.id)
    const hand = stockOnHand(moves, on)
    const days = i.category === 'feed' ? daysOfStock(moves, on) : null
    if (hand < 0) out.push({ id: `neg:${i.id}`, severity: 'attention', kind: 'negative_stock', subject: i.name, link: `/stock/${i.id}`, advice: false, values: {} })
    else if ((i.reorder_level_milli > 0 && hand <= i.reorder_level_milli) || (days !== null && days <= LOW_STOCK_DAYS)) {
      out.push({ id: `reorder:${i.id}`, severity: 'attention', kind: 'reorder', subject: i.name, link: `/stock/${i.id}`, advice: false, values: { days: days ?? '-' } })
    }
    for (const l of lotsOnHand(moves).filter((x) => x.expiry <= addDays(on, EXPIRY_WARNING_DAYS))) {
      const expired = l.expiry < on
      out.push({ id: `expiry:${i.id}:${l.lot}:${l.expiry}`, severity: expired ? 'attention' : 'info', kind: expired ? 'expired' : 'expiring', subject: i.name, link: `/stock/${i.id}`, advice: false, values: { lot: l.lot || '-', date: l.expiry } })
    }
  }
  for (const s of d.sales) {
    const balance = s.due_date && s.due_date < on ? saleBalance(s, d.payments) : 0
    if (balance > 0) out.push({ id: `due:${s.id}`, severity: 'attention', kind: 'overdue', subject: s.receipt_no, link: `/sale/${s.id}`, advice: false, values: { amount: balance, date: s.due_date! } })
  }
  const nameOf = (id: string | null) => d.suppliers.find((s) => s.id === id)?.name ?? ''
  for (const a of accounts(d, on)) if (a.oldestDue) {
    out.push({ id: `bill:${a.supplierId ?? 'none'}`, severity: 'attention', kind: 'bill_overdue', subject: nameOf(a.supplierId) || '–', link: `/supplier/${a.supplierId ?? 'none'}`, advice: false, values: { amount: a.overdue, date: a.oldestDue } })
  }
  const { unused } = depositUse(d.expenses, d.payments)
  for (const o of d.orders) {
    const base = { subject: o.order_no, link: `/order/${o.id}`, advice: false, severity: 'attention' as const }
    if (deliveryMismatch(o, d)) out.push({ ...base, id: `mismatch:${o.id}`, kind: 'order_mismatch', values: { supplier: nameOf(o.supplier_id) } })
    else if (o.status === 'ordered' && o.expected_date && o.expected_date < on && orderState(o, d) !== 'received') out.push({ ...base, id: `late:${o.id}`, kind: 'order_late', values: { supplier: nameOf(o.supplier_id), date: o.expected_date } })
  }
  for (const o of d.orders) {
    if (unused.has(o.id) && !['waiting', 'part'].includes(orderState(o, d))) out.push({ id: `advance:${o.id}`, severity: 'attention', kind: 'order_advance', subject: o.order_no, link: `/order/${o.id}`, advice: false, values: { amount: unused.get(o.id)!, supplier: nameOf(o.supplier_id) } })
  }
  for (const { task, due } of openTasks(d.tasks, d.taskEvents)) {
    if (!due || due > on) continue
    const late = due < on
    out.push({ id: `task:${task.id}`, severity: task.urgent ? 'urgent' : late ? 'attention' : 'info', kind: late ? 'task_late' : 'task_due', subject: task.title, link: `/task/${task.id}`, advice: false, values: { date: due } })
  }
  for (const x of d.documents) {
    if (x.status !== 'active' || !x.expiry_date || x.expiry_date > addDays(on, EXPIRY_WARNING_DAYS)) continue
    const over = x.expiry_date < on
    out.push({ id: `document:${x.id}`, severity: over ? 'attention' : 'info', kind: over ? 'document_expired' : 'document_expiring', subject: x.title, link: `/document/${x.id}`, advice: false, values: { date: x.expiry_date } })
  }
  const rank = { urgent: 0, attention: 1, info: 2 }
  return out.sort((x, y) => rank[x.severity] - rank[y.severity])
}
