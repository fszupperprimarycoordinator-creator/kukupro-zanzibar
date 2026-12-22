import { depositUse, paidAmount } from './finance'
import { netBirds } from './flock'
import { netStock } from './inventory'
import { priceOf } from './units'
import type { Batch, BirdMovement, Expense, OrderLine, Payment, PurchaseOrder, StockMovement, Supplier } from './schemas'

/**
 * Orders, deliveries and money owed.
 *
 * An order is a plan: it changes no stock, cost or cash. What arrived is read
 * from the stock ledger (or the flock's arrival), and what is owed is read from
 * expenses and payments, so the figures here cannot disagree with Finance.
 */

/** Base units (thousandths) in an order line: 10 bags of 50 kg = 500 kg. */
export const lineBase = (l: Pick<OrderLine, 'quantity_milli' | 'unit_milli'>): number => Math.round((l.quantity_milli * l.unit_milli) / 1000)
export const orderLineTotal = (l: Pick<OrderLine, 'quantity_milli' | 'unit_price_tzs'>): number | null => (l.unit_price_tzs === null ? null : priceOf(l.quantity_milli, l.unit_price_tzs))
/** Sum of the priced lines, and how many have no price: an unknown price is never counted as zero silently. */
export function orderTotal(lines: readonly OrderLine[]): { total: number; unpriced: number } {
  return { total: lines.reduce((s, l) => s + (orderLineTotal(l) ?? 0), 0), unpriced: lines.filter((l) => l.unit_price_tzs === null).length }
}

export interface OrderRecords { stock: readonly StockMovement[]; birds: readonly BirdMovement[]; batches: readonly Batch[] }
export interface LineProgress { line: OrderLine; ordered: number; received: number; outstanding: number }
export function orderProgress(o: PurchaseOrder, r: OrderRecords): LineProgress[] {
  return o.lines.map((line) => {
    const ordered = lineBase(line)
    if (line.batch_id) {
      const arrived = o.status === 'ordered' || o.status === 'closed' ? netBirds(r.birds.filter((m) => m.batch_id === line.batch_id), ['placement']) * 1000 : 0
      // A flock arrives once. A shortfall is settled by the arrival count.
      const open = (r.batches.find((b) => b.id === line.batch_id)?.status ?? 'planned') === 'planned'
      return { line, ordered, received: arrived, outstanding: open ? ordered : 0 }
    }
    const received = netStock(r.stock.filter((m) => m.order_id === o.id && m.order_line_id === line.id), ['purchase'])
    return { line, ordered, received, outstanding: Math.max(0, ordered - received) }
  })
}
export type OrderState = 'draft' | 'waiting' | 'part' | 'received' | 'closed' | 'cancelled'
export function orderState(o: PurchaseOrder, r: OrderRecords): OrderState {
  if (o.status !== 'ordered') return o.status
  const p = orderProgress(o, r)
  if (p.every((x) => x.outstanding === 0)) return 'received'
  return p.some((x) => x.received > 0 || x.outstanding < x.ordered) ? 'part' : 'waiting'
}
/** Two offline phones can record the same delivery, or one can receive what another cancelled. Both records are kept; this finds them. */
export function deliveryMismatch(o: PurchaseOrder, r: OrderRecords): boolean {
  return o.kind === 'stock' && orderProgress(o, r).some((x) => x.received > (o.status === 'cancelled' ? 0 : x.ordered))
}
/** What is still to come of one stock item, over all open orders. */
export function onOrder(itemId: string, orders: readonly PurchaseOrder[], r: OrderRecords): number {
  return orders.filter((o) => o.status === 'ordered').flatMap((o) => orderProgress(o, r)).filter((p) => p.line.item_id === itemId).reduce((s, p) => s + p.outstanding, 0)
}

/** Shares a delivery charge over the goods by cost. The parts always add up to the charge. */
export function shareCharge(costs: readonly number[], charge: number): number[] {
  const sum = costs.reduce((a, b) => a + b, 0)
  let before = 0, given = 0
  return costs.map((cost) => {
    before += cost
    const upTo = sum > 0 ? Math.round((charge * before) / sum) : 0
    const part = upTo - given
    given = upTo
    return cost + part
  })
}

// ---------------------------------------------------------------- owed

export interface Bill { expense: Expense; paid: number; balance: number }
/** Every purchase or cost that still stands, with what is left to pay. */
export function bills(expenses: readonly Expense[], payments: readonly Payment[], asOf?: string): Bill[] {
  const reversed = new Set(expenses.map((e) => e.reverses_id))
  const by = new Map<string, Payment[]>()
  for (const p of payments) if (p.expense_id && (!asOf || p.payment_date <= asOf)) by.set(p.expense_id, [...(by.get(p.expense_id) ?? []), p])
  const deposits = depositUse(expenses, payments, asOf).byExpense
  return expenses.filter((e) => !e.reverses_id && !reversed.has(e.id) && e.treatment !== 'opening_stock' && (!asOf || e.expense_date <= asOf)).map((expense) => {
    const paid = paidAmount(by.get(expense.id) ?? []) + (deposits.get(expense.id) ?? 0)
    return { expense, paid, balance: expense.amount_tzs - paid }
  })
}
export const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
/** Entries made before the supplier list existed carry only a name; an identical name counts as the same supplier. */
export function supplierOf(e: Pick<Expense, 'supplier_id' | 'supplier'>, suppliers: readonly Supplier[]): string | null {
  return e.supplier_id ?? (e.supplier ? suppliers.find((s) => sameName(s.name, e.supplier))?.id ?? null : null)
}
export interface Account { supplierId: string | null; bills: Bill[]; owed: number; overdue: number; oldestDue: string | null
  /** Paid on orders before delivery and not used yet. */
  advance: number }
/** One account per supplier with purchases, plus one (null) for purchases without a listed supplier. */
export function accounts(d: { suppliers: readonly Supplier[]; expenses: readonly Expense[]; payments: readonly Payment[]; orders: readonly PurchaseOrder[] }, on: string): Account[] {
  const map = new Map<string | null, Account>()
  const blank = (supplierId: string | null): Account => ({ supplierId, bills: [], owed: 0, overdue: 0, oldestDue: null, advance: 0 })
  for (const [orderId, amount] of depositUse(d.expenses, d.payments).unused) {
    const id = d.orders.find((o) => o.id === orderId)?.supplier_id ?? null
    const a = map.get(id) ?? blank(id)
    a.advance += amount
    map.set(id, a)
  }
  for (const bill of bills(d.expenses, d.payments)) {
    const id = supplierOf(bill.expense, d.suppliers)
    const a = map.get(id) ?? blank(id)
    a.bills.push(bill)
    a.owed += bill.balance
    const due = bill.expense.due_date
    if (bill.balance > 0 && due && due < on) {
      a.overdue += bill.balance
      if (!a.oldestDue || due < a.oldestDue) a.oldestDue = due
    }
    map.set(id, a)
  }
  return [...map.values()]
}
/** Splits one payment over unpaid bills, the earliest due (or bought) first. */
export function splitPayment(unpaid: readonly Bill[], amount: number): { expenseId: string; amount: number }[] {
  const when = (b: Bill) => b.expense.due_date ?? b.expense.expense_date
  let left = amount
  return unpaid.filter((b) => b.balance > 0).sort((a, b) => when(a).localeCompare(when(b)) || a.expense.created_at.localeCompare(b.expense.created_at)).flatMap((b) => {
    const part = Math.min(left, b.balance)
    left -= part
    return part > 0 ? [{ expenseId: b.expense.id, amount: part }] : []
  })
}
