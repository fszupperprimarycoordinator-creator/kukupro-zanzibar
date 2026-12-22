import { addDays } from './dates'
import { computeBudget, HORIZON_DAYS, MONTHS, type LineLike } from './budget'
import type { Budget, Expense, InventoryItem, Payment, PurchaseOrder } from './schemas'

/**
 * The budget's 12 months beside the money that really moved.
 *
 * Start-up (the plan's one-off costs) is kept apart from the monthly figures:
 * buildings and equipment whenever paid, everything paid before the start date,
 * and chicks paid for during the first month.
 */
export const KINDS = ['feed', 'chicks', 'other'] as const
export type Kind = (typeof KINDS)[number]
export interface Flow { in: number; feed: number; chicks: number; other: number; net: number }
export interface MonthCompare { n: number; from: string; to: string; state: 'done' | 'now' | 'ahead'; plan: Flow; actual: Flow; planTotal: number; actualTotal: number | null }
export interface Comparison {
  startUp: { plan: number; actual: number }
  months: MonthCompare[]
  /** Finished months only: an unfinished month beside a whole planned one would mislead. */
  done: { months: number; plan: Flow; actual: Flow } | null
  /** Cash after month 12 if the months not finished yet go exactly to plan. */
  yearEnd: { plan: number; expected: number }
  /** Months, among the finished ones, without any payment recorded. */
  empty: number[]
}
export interface CompareData { expenses: readonly Expense[]; payments: readonly Payment[]; orders: readonly PurchaseOrder[]; items: readonly InventoryItem[] }

const flow = (): Flow => ({ in: 0, feed: 0, chicks: 0, other: 0, net: 0 })
const settle = (f: Flow): Flow => ({ ...f, net: f.in - f.feed - f.chicks - f.other })
const add = (a: Flow, b: Flow): Flow => ({ in: a.in + b.in, feed: a.feed + b.feed, chicks: a.chicks + b.chicks, other: a.other + b.other, net: a.net + b.net })
/** First day of budget month n (0-based); month 12 gives the day after the plan ends. */
export const budgetMonthStart = (start: string, n: number): string => addDays(start, Math.ceil((n * HORIZON_DAYS) / MONTHS))

export function compareBudget(budget: Pick<Budget, 'assumptions' | 'start_date'>, lines: readonly LineLike[], d: CompareData, today: string): Comparison {
  const plan = computeBudget(budget.assumptions, lines, budget.start_date)
  const upFront = plan.capital + plan.contingency + plan.preOperating + plan.livestock
  const from = Array.from({ length: MONTHS + 1 }, (_, n) => budgetMonthStart(budget.start_date, n))
  const expenses = new Map(d.expenses.map((e) => [e.id, e]))
  const feedItems = new Set(d.items.filter((i) => i.category === 'feed').map((i) => i.id))
  const orderKind = (o: PurchaseOrder | undefined): Kind => (o?.kind === 'chicks' ? 'chicks' : o && o.lines.length > 0 && o.lines.every((l) => l.item_id && feedItems.has(l.item_id)) ? 'feed' : 'other')
  const orders = new Map(d.orders.map((o) => [o.id, o]))

  let startUp = 0
  const actual = Array.from({ length: MONTHS }, flow)
  for (const p of d.payments) {
    if (p.payment_date > today || p.payment_date >= from[MONTHS]!) continue
    const amount = p.reverses_id ? -p.amount_tzs : p.amount_tzs
    const month = from.findLastIndex((x) => x <= p.payment_date)
    if (p.sale_id) { if (month < 0) startUp -= amount; else actual[month]!.in += amount; continue }
    const expense = p.expense_id ? expenses.get(p.expense_id) : undefined
    const kind: Kind = p.order_id ? orderKind(orders.get(p.order_id)) : expense?.category === 'feed' || expense?.category === 'chicks' ? expense.category : 'other'
    const paid = p.direction === 'out' ? amount : -amount
    if (month < 0 || expense?.treatment === 'capital' || (kind === 'chicks' && month === 0)) startUp += paid
    else actual[month]![kind] += paid
  }

  let planTotal = -upFront, actualTotal = -startUp
  const months = plan.months.map((m, n): MonthCompare => {
    const p = settle({ in: m.revenue, feed: m.feed, chicks: m.chicks, other: m.costs - m.feed - m.chicks, net: 0 })
    const a = settle(actual[n]!)
    const to = addDays(from[n + 1]!, -1)
    const state = to < today ? 'done' : from[n]! <= today ? 'now' : 'ahead'
    planTotal += p.net
    actualTotal += a.net
    return { n: n + 1, from: from[n]!, to, state, plan: p, actual: a, planTotal, actualTotal: state === 'ahead' ? null : actualTotal }
  })
  const finished = months.filter((m) => m.state === 'done')
  const sum = (key: 'plan' | 'actual', rows: MonthCompare[]) => rows.reduce((s, m) => add(s, m[key]), flow())
  return {
    startUp: { plan: upFront, actual: startUp }, months,
    done: finished.length ? { months: finished.length, plan: sum('plan', finished), actual: sum('actual', finished) } : null,
    yearEnd: { plan: planTotal, expected: -startUp + sum('actual', finished).net + sum('plan', months.filter((m) => m.state !== 'done')).net },
    empty: finished.filter((m) => !m.actual.in && !m.actual.feed && !m.actual.chicks && !m.actual.other).map((m) => m.n),
  }
}
