import { averageUnitCost, netStock, valueAt } from './inventory'
import { netBirds } from './flock'
import { priceOf } from './units'
import type { BirdMovement, Expense, InventoryItem, Payment, Sale, SaleItem, StockMovement } from './schemas'

export function lineTotal(quantityMilli: number, unitPriceTzs: number, discountTzs: number): number {
  return priceOf(quantityMilli, unitPriceTzs) - discountTzs
}
export function invoiceTotal(lineTotals: readonly number[], chargesTzs: number): number {
  return lineTotals.reduce((a, b) => a + b, 0) + chargesTzs
}
export function paidAmount(payments: readonly Payment[]): number {
  return payments.reduce((a, p) => a + (p.reverses_id ? -p.amount_tzs : p.amount_tzs), 0)
}
export function saleBalance(sale: Sale, payments: readonly Payment[]): number {
  if (sale.status === 'void') return 0
  return sale.total_tzs - paidAmount(payments.filter((p) => p.sale_id === sale.id))
}
export interface DepositUse { byExpense: Map<string, number>; unused: Map<string, number> }
/**
 * Money paid on an order before delivery covers what that order later costs,
 * the earliest due first. This is worked out from the records, never stored, so
 * it also holds when phones record payments and deliveries offline.
 */
export function depositUse(expenses: readonly Expense[], payments: readonly Payment[], asOf = '9999-12-31'): DepositUse {
  const left = new Map<string, number>(), direct = new Map<string, number>(), byExpense = new Map<string, number>()
  for (const p of payments) {
    if (p.payment_date > asOf) continue
    const amount = p.reverses_id ? -p.amount_tzs : p.amount_tzs
    if (p.order_id) left.set(p.order_id, (left.get(p.order_id) ?? 0) + (p.direction === 'out' ? amount : -amount))
    else if (p.expense_id) direct.set(p.expense_id, (direct.get(p.expense_id) ?? 0) + amount)
  }
  if (left.size > 0) {
    const reversed = new Set(expenses.map((e) => e.reverses_id))
    const when = (e: Expense) => e.due_date ?? e.expense_date
    const covered = expenses.filter((e) => e.order_id && left.has(e.order_id) && !e.reverses_id && !reversed.has(e.id) && e.expense_date <= asOf)
      .sort((a, b) => when(a).localeCompare(when(b)) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    for (const e of covered) {
      const part = Math.max(0, Math.min(left.get(e.order_id!)!, e.amount_tzs - (direct.get(e.id) ?? 0)))
      if (part === 0) continue
      byExpense.set(e.id, part)
      left.set(e.order_id!, left.get(e.order_id!)! - part)
    }
  }
  return { byExpense, unused: new Map([...left].filter(([, amount]) => amount > 0)) }
}
export function signedExpense(e: Expense): number {
  return e.reverses_id ? -e.amount_tzs : e.amount_tzs
}

export interface FinanceData {
  sales: Sale[]; saleItems: SaleItem[]; expenses: Expense[]; payments: Payment[]
  items: InventoryItem[]; stock: StockMovement[]; birds: BirdMovement[]
}
export interface ProfitAndLoss {
  revenueByProduct: Record<string, number>
  revenue: number
  costs: Record<string, number>
  totalCosts: number
  result: number
  birdsSold: number
  costPerBirdSold: number | null
  /** Items used without any recorded purchase cost: the result is overstated by an unknown amount. */
  uncostedItems: string[]
  /** Operating costs not assigned to a batch; only reported in a batch view. */
  unallocatedCosts: number
}
/**
 * Accrual profit and loss for a period.
 * - Revenue: non-void sales by sale date, paid or not. Delivery charges are farm-level revenue.
 * - Stock (feed, medicine…): expensed when issued or wasted at average cost, never when bought.
 * - Capital purchases are excluded and depreciation is not calculated.
 */
export function profitAndLoss(d: FinanceData, from: string, to: string, batchId?: string): ProfitAndLoss {
  const within = (date: string) => date >= from && date <= to
  const sales = new Map(d.sales.filter((s) => s.status === 'final' && within(s.sale_date)).map((s) => [s.id, s]))
  const revenueByProduct: Record<string, number> = {}
  for (const i of d.saleItems) {
    if (!sales.has(i.sale_id) || (batchId && i.batch_id !== batchId)) continue
    revenueByProduct[i.product] = (revenueByProduct[i.product] ?? 0) + i.line_total_tzs
  }
  if (!batchId) {
    const charges = [...sales.values()].reduce((a, s) => a + s.charges_tzs, 0)
    if (charges) revenueByProduct.charges = charges
  }

  const costs: Record<string, number> = {}
  let unallocatedCosts = 0
  for (const e of d.expenses) {
    if (e.treatment !== 'operating' || !within(e.expense_date)) continue
    if (batchId && e.batch_id !== batchId) {
      if (!e.batch_id) unallocatedCosts += signedExpense(e)
      continue
    }
    costs[e.category] = (costs[e.category] ?? 0) + signedExpense(e)
  }

  const expenseMap = new Map(d.expenses.map((e) => [e.id, e]))
  const uncostedItems: string[] = []
  for (const item of d.items) {
    if (item.category === 'produce') continue
    const all = d.stock.filter((m) => m.item_id === item.id)
    const scoped = batchId ? all.filter((m) => m.batch_id === batchId) : all
    const used = netStock(scoped, ['issue', 'wastage', 'expiry'], from, to)
    if (used === 0) continue
    const value = valueAt(used, averageUnitCost(all, expenseMap, to))
    if (value === null) { uncostedItems.push(item.name); continue }
    const category = item.category === 'feed' ? 'feed'
      : item.category === 'medicine' || item.category === 'vaccine' ? 'health'
      : item.category === 'packaging' ? 'packaging'
      : item.category === 'fuel' ? 'utilities' : 'other'
    costs[category] = (costs[category] ?? 0) + value
  }

  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0)
  const revenue = sum(revenueByProduct)
  const totalCosts = sum(costs)
  const birdsSold = netBirds(batchId ? d.birds.filter((m) => m.batch_id === batchId) : d.birds, ['sale'], from, to)
  return {
    revenueByProduct, revenue, costs, totalCosts, result: revenue - totalCosts,
    birdsSold, costPerBirdSold: birdsSold > 0 ? Math.round(totalCosts / birdsSold) : null,
    uncostedItems, unallocatedCosts,
  }
}

export interface CashFlow { received: number; paidOperating: number; paidCapital: number; net: number; receivables: number; payables: number; advances: number }
/** Money that actually moved, by payment date. Balances owed are as at `to`. */
export function cashFlow(d: Pick<FinanceData, 'sales' | 'expenses' | 'payments'>, from: string, to: string): CashFlow {
  const expenses = new Map(d.expenses.map((e) => [e.id, e]))
  let received = 0, paidOperating = 0, paidCapital = 0
  for (const p of d.payments) {
    if (p.payment_date < from || p.payment_date > to) continue
    const amount = p.reverses_id ? -p.amount_tzs : p.amount_tzs
    // Money a supplier returns is a smaller purchase, not income.
    if (p.order_id) paidOperating += p.direction === 'out' ? amount : -amount
    else if (p.direction === 'in') received += amount
    else if (expenses.get(p.expense_id!)?.treatment === 'capital') paidCapital += amount
    else paidOperating += amount
  }
  const upTo = d.payments.filter((p) => p.payment_date <= to)
  const receivables = d.sales.filter((s) => s.sale_date <= to).reduce((a, s) => a + saleBalance(s, upTo), 0)
  const billed = d.expenses.filter((e) => e.treatment !== 'opening_stock' && e.expense_date <= to).reduce((a, e) => a + signedExpense(e), 0)
  const deposits = depositUse(d.expenses, d.payments, to)
  const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  const payables = billed - paidAmount(upTo.filter((p) => p.expense_id)) - total(deposits.byExpense)
  return { received, paidOperating, paidCapital, net: received - paidOperating - paidCapital, receivables, payables, advances: total(deposits.unused) }
}
