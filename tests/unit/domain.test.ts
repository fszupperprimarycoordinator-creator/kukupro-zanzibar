import { describe, expect, it } from 'vitest'
import { bird } from '../helpers'
import { addDays, dateInZone, daysBetween, isIsoDate } from '../../src/domain/dates'
import { firstNegativeDate, henDayPercent, liveBirds, mortality, netEggs } from '../../src/domain/flock'
import { averageUnitCost, daysOfStock, stockOnHand } from '../../src/domain/inventory'
import { cashFlow, invoiceTotal, lineTotal, profitAndLoss, type FinanceData } from '../../src/domain/finance'
import { parseNumber, priceOf, toMilli } from '../../src/domain/units'
import { applyWhatIf, chickOrder, computeBudget, defaultAssumptions, defaultLines, floorArea, forecastGroup, NO_CHANGE, resizedLines, SCENARIOS, type LineLike } from '../../src/domain/budget'
import type { EggLog, Expense, InventoryItem, Payment, Sale, SaleItem, StockMovement } from '../../src/domain/schemas'

const meta = { farm_id: 'f', created_at: '', updated_at: '', created_by: 'u', updated_by: 'u', version: 0 }
const stock = (kind: StockMovement['kind'], kg: number, event_date: string, x: Partial<StockMovement> = {}): StockMovement => ({
  ...meta, id: crypto.randomUUID(), item_id: 'feed', kind, quantity_milli: toMilli(kg), event_date, entered_quantity: '', entered_unit: '', batch_id: null, log_id: null,
  sale_id: null, egg_log_id: null, expense_id: null, treatment_id: null, lot: '', expiry_date: null, notes: '', order_id: null, order_line_id: null, reverses_id: null, ...x,
})
const expense = (id: string, amount_tzs: number, treatment: Expense['treatment'], x: Partial<Expense> = {}): Expense => ({
  ...meta, id, expense_date: '2026-01-05', category: 'other', description: '', supplier: '', amount_tzs, batch_id: null, treatment, supplier_id: null, order_id: null, due_date: null, reverses_id: null, ...x,
})
const pay = (x: Partial<Payment>): Payment => ({ ...meta, id: crypto.randomUUID(), direction: 'in', sale_id: null, expense_id: null, order_id: null, amount_tzs: 0, payment_date: '2026-01-10', method: 'cash', reference: '', reverses_id: null, ...x })

describe('units and dates', () => {
  it('parses typed numbers strictly', () => {
    expect(parseNumber('1,250')).toBe(1250)
    expect(parseNumber(' 12.5 ')).toBe(12.5)
    for (const bad of ['', '-3', '1e5', 'abc', '1.2.3']) expect(parseNumber(bad)).toBeNull()
  })
  it('keeps money whole', () => {
    expect(priceOf(toMilli(0.1) + toMilli(0.2), 1000)).toBe(300)
    expect(priceOf(toMilli(2.5), 1333)).toBe(3333)
  })
  it('uses the farm day, not the UTC day', () => {
    expect(dateInZone(new Date('2026-03-01T21:30:00Z'))).toBe('2026-03-02')
    expect(dateInZone(new Date('2026-03-01T20:59:00Z'))).toBe('2026-03-01')
  })
  it('handles month ends and rejects impossible dates', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(isIsoDate('2026-02-30')).toBe(false)
  })
})

describe('bird counts', () => {
  const all = [bird('placement', 1000, '2026-01-01'), bird('death', 5, '2026-01-02'), bird('cull', 2, '2026-01-03'), bird('sale', 100, '2026-01-10'),
    bird('transfer_out', 50, '2026-01-11'), bird('transfer_in', 10, '2026-01-12'), bird('addition', 20, '2026-01-13')]
  it('follows the documented formula', () => {
    expect(liveBirds(all)).toBe(1000 + 20 + 10 - 5 - 2 - 100 - 50)
    expect(liveBirds(all, '2026-01-02')).toBe(995)
  })
  it('a reversal cancels exactly its original', () => {
    const death = all[1]!
    const undone = [...all, bird('death', 5, '2026-01-02', { reverses_id: death.id })]
    expect(liveBirds(undone)).toBe(liveBirds(all) + 5)
    expect(mortality(undone).deaths).toBe(0)
  })
  it('finds a past shortage even when today looks fine', () => {
    expect(firstNegativeDate([bird('placement', 10, '2026-01-05'), bird('death', 3, '2026-01-04')])).toBe('2026-01-04')
    expect(firstNegativeDate(all)).toBeNull()
  })
  it('states the mortality denominator', () => {
    const m = mortality(all)
    expect(m).toMatchObject({ deaths: 5, denominator: 1030, hasLateAdditions: true })
    expect(m.percent).toBeCloseTo(0.4854, 3)
    expect(mortality([]).percent).toBeNull()
  })
})

describe('eggs', () => {
  const egg = (log_date: string, total: number, cracked = 0, x: Partial<EggLog> = {}): EggLog => ({ ...meta, id: crypto.randomUUID(), batch_id: 'b', log_id: null, log_date, total, cracked, dirty: 0, rejected: 0, reverses_id: null, ...x })
  it('hen-day uses the chosen numerator and live birds on recorded days only', () => {
    const birds = [bird('placement', 100, '2026-01-01'), bird('death', 20, '2026-01-03')]
    const logs = [egg('2026-01-02', 80, 10), egg('2026-01-03', 60)]
    expect(henDayPercent(logs, birds, '2026-01-01', '2026-01-31', 'total').percent).toBeCloseTo((140 / 180) * 100)
    expect(henDayPercent(logs, birds, '2026-01-01', '2026-01-31', 'saleable').percent).toBeCloseTo((130 / 180) * 100)
    expect(henDayPercent([], birds, '2026-01-01', '2026-01-31', 'total').percent).toBeNull()
  })
  it('a corrected egg count leaves no trace in totals', () => {
    const first = egg('2026-01-02', 80, 10)
    const logs = [first, egg('2026-01-02', 80, 10, { reverses_id: first.id })]
    expect(netEggs(logs)).toEqual({ total: 0, saleable: 0, cracked: 0, dirty: 0, rejected: 0 })
    expect(henDayPercent(logs, [bird('placement', 100, '2026-01-01')], '2026-01-01', '2026-01-31', 'total').percent).toBeNull()
  })
})

describe('stock', () => {
  const moves = [stock('opening', 100, '2026-01-01'), stock('purchase', 500, '2026-01-02', { expense_id: 'e1' }), stock('issue', 50, '2026-01-03'), stock('issue', 50, '2026-01-04'), stock('wastage', 10, '2026-01-04')]
  it('balance reconciles with the ledger', () => expect(stockOnHand(moves)).toBe(toMilli(490)))
  it('days remaining uses days since first use', () => {
    expect(daysOfStock(moves, '2026-01-04')).toBe(9)
    expect(daysOfStock([moves[0]!], '2026-01-04')).toBeNull()
  })
  it('unknown cost stays unknown', () => {
    expect(averageUnitCost(moves, new Map())).toBeNull()
    expect(averageUnitCost(moves, new Map([['e1', expense('e1', 500_000, 'stock')]]))).toBe(1000)
  })
})

describe('finance', () => {
  const sale = (id: string, total_tzs: number, status: Sale['status'] = 'final'): Sale => ({ ...meta, id, receipt_no: id, buyer_id: null, sale_date: '2026-01-10', due_date: null, charges_tzs: 0, total_tzs, delivery: '', notes: '', status, void_reason: '', withdrawal_note: '' })
  const line = (sale_id: string, line_total_tzs: number): SaleItem => ({ ...meta, id: crypto.randomUUID(), sale_id, product: 'live_bird', description: '', batch_id: 'b', item_id: null, quantity_milli: 1000, unit: 'bird', eggs_per_unit: null, birds: 1, unit_price_tzs: line_total_tzs, discount_tzs: 0, line_total_tzs })
  const feed: InventoryItem = { ...meta, id: 'feed', name: 'Feed', category: 'feed', base_unit: 'kg', pack_name: 'bag', pack_size_milli: 50_000, reorder_level_milli: 0, active: true }
  const data: FinanceData = {
    sales: [sale('s1', 100_000), sale('s2', 999_999, 'void')], saleItems: [line('s1', 100_000), line('s2', 999_999)],
    expenses: [expense('feed1', 50_000, 'stock', { category: 'feed' }), expense('cap', 2_000_000, 'capital'), expense('wage', 30_000, 'operating', { category: 'labour' })],
    payments: [pay({ sale_id: 's1', amount_tzs: 40_000 }), pay({ direction: 'out', expense_id: 'feed1', amount_tzs: 50_000 }), pay({ direction: 'out', expense_id: 'cap', amount_tzs: 2_000_000 })],
    items: [feed], stock: [stock('purchase', 50, '2026-01-05', { expense_id: 'feed1' }), stock('issue', 10, '2026-01-06', { batch_id: 'b' })], birds: [bird('sale', 1, '2026-01-10')],
  }
  it('totals a sale line and invoice', () => {
    expect(lineTotal(toMilli(12), 9_500, 4_000)).toBe(110_000)
    expect(invoiceTotal([110_000, 5_000], 2_000)).toBe(117_000)
  })
  it('P&L counts feed when used, excludes capital and void sales, and includes unpaid sales', () => {
    const r = profitAndLoss(data, '2026-01-01', '2026-01-31')
    expect(r.revenue).toBe(100_000)
    expect(r.costs).toEqual({ labour: 30_000, feed: 10_000 })
    expect(r.result).toBe(60_000)
  })
  it('batch P&L reports shared costs instead of hiding them', () => {
    const r = profitAndLoss(data, '2026-01-01', '2026-01-31', 'b')
    expect(r.totalCosts).toBe(10_000)
    expect(r.unallocatedCosts).toBe(30_000)
  })
  it('names stock used without a known cost', () => {
    expect(profitAndLoss({ ...data, expenses: [] }, '2026-01-01', '2026-01-31').uncostedItems).toEqual(['Feed'])
  })
  it('cash flow counts only money that moved', () => {
    expect(cashFlow(data, '2026-01-01', '2026-01-31')).toEqual({ received: 40_000, paidOperating: 50_000, paidCapital: 2_000_000, net: -2_010_000, receivables: 60_000, payables: 30_000, advances: 0 })
  })
})

describe('budget', () => {
  const birds = { chotara: 0, kienyeji: 0, broiler: 1000, layers: 0 }
  const priced = () => {
    const a = defaultAssumptions(birds)
    const b = a.groups.broiler
    Object.assign(b, { extra_pct: 0, chick_price_tzs: 2_000, bird_price_tzs: 10_000, mortality_pct: 0, feed_wastage_pct: 0, repeat_cycles: false })
    b.feed_phases = [{ name: 'All', from_day: 0, to_day: 1000, g_per_bird_day: 100, price_per_kg_tzs: 1_000 }]
    return a
  }
  const l = (cost_type: LineLike['cost_type'], price: number, x: Partial<LineLike> = {}): LineLike => ({ section: 'land', label_key: null, production_group: null, cost_type, quantity_milli: 1000, unit_price_tzs: price, active: true, confidence: 'user_entered', ...x })

  it('order and floor area formulas', () => {
    expect(chickOrder({ birds: 1000, extra_pct: 3 })).toBe(1030)
    expect(floorArea({ birds: 1000, space_m2_per_bird: 0.11 })).toBe(110)
  })
  it('hand-checked single broiler flock', () => {
    const f = forecastGroup(priced().groups.broiler, 50)
    expect(f.feedKg).toBeCloseTo(4200) // 1000 birds × 42 days × 0.1 kg
    expect(f.phases[0]!.bags).toBe(84)
    expect(f.firstRevenueDay).toBe(42)
    expect(f.revenueByMonth.reduce((a, b) => a + b)).toBe(10_000_000)
  })
  it('separates capital, pre-operating, livestock, running costs and working capital', () => {
    const r = computeBudget(priced(), [l('capital', 1_000_000), l('pre_operating', 50_000), l('monthly', 100_000), l('capital', 9, { active: false })], '2026-01-01')
    expect(r).toMatchObject({ capital: 1_000_000, contingency: 100_000, preOperating: 50_000, livestock: 2_000_000, missingPrices: 0, firstRevenueDate: '2026-02-12' })
    // Two months of running costs before the first sale: 4.2m feed + 2 × 100k.
    expect(r.workingCapital).toBe(4_400_000)
    expect(r.monthlyOperating).toBe(Math.round((4_200_000 + 1_200_000) / 12))
    expect(r.totalFunding).toBe(3_150_000 + r.workingCapital + 3 * r.monthlyOperating)
    expect(r.months.at(-1)!.cumulative).toBe(-3_150_000 + r.yearOperatingResult)
  })
  it('repeats an all-out flock and buys chicks again', () => {
    const a = priced()
    a.groups.broiler.repeat_cycles = true
    const f = forecastGroup(a.groups.broiler, 50)
    expect(f.laterChicksByMonth.reduce((x, y) => x + y)).toBe(6 * 2_000_000) // cycles start on days 56, 112 … 336
  })
  it('counts blank prices instead of treating them as free', () => {
    const a = defaultAssumptions({ chotara: 1000, kienyeji: 1000, broiler: 1000, layers: 1000 })
    const seeds = defaultLines(a).map((s) => ({ ...s, unit_price_tzs: 0, active: true, confidence: 'missing' as const }))
    const r = computeBudget(a, seeds, '2026-01-01')
    expect(r.missingPrices).toBeGreaterThan(seeds.length)
    expect(r.totalFunding).toBe(0)
    expect(r.breakEvenMonth).toBeNull()
  })
  it('what-if changes only what it names, and scenarios are ordered', () => {
    const a = priced()
    expect(applyWhatIf(a, NO_CHANGE)).toEqual(a)
    const more = computeBudget(a, [], '2026-01-01', { ...NO_CHANGE, feedPrice: 10 })
    const base = computeBudget(a, [], '2026-01-01')
    expect(more.groups.broiler.feedCost).toBe(4_620_000)
    expect(more.livestock).toBe(base.livestock)
    const [low, high] = [computeBudget(a, [], '2026-01-01', SCENARIOS.low), computeBudget(a, [], '2026-01-01', SCENARIOS.high)]
    expect(low.yearOperatingResult).toBeLessThan(base.yearOperatingResult)
    expect(high.yearOperatingResult).toBeGreaterThan(base.yearOperatingResult)
  })
  it('resizes calculated quantities with the flock but keeps typed ones', () => {
    const before = priced(), after = priced()
    after.groups.broiler.birds = 2000
    const lines = defaultLines(before).map((x) => (x.label_key === 'equip_feeders' ? { ...x, quantity_milli: 7000 } : x))
    const changed = Object.fromEntries(resizedLines(before, after, lines).map((r) => [r.line.label_key, r.quantity_milli]))
    expect(changed.house_roof).toBe(220_000)
    expect(changed.equip_feeders).toBeUndefined()
    const line = l('capital', 100, { production_group: 'broiler' })
    expect(computeBudget(before, [line], '2026-01-01', { ...NO_CHANGE, birds: 100 }).capital).toBe(200)
  })
  it('flags ages with no feed phase', () => {
    const a = priced()
    a.groups.broiler.feed_phases[0]!.to_day = 20
    expect(forecastGroup(a.groups.broiler, 50).hasFeedGap).toBe(true)
  })
})
