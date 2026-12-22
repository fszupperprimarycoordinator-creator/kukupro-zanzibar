import type { Key, Translate } from '../i18n'
import { addDays, formatDate } from '../domain/dates'
import { ageInDays, liveBirds, mortality, netBirds, netEggs } from '../domain/flock'
import { averageUnitCost, daysOfStock, netStock, stockOnHand, valueAt } from '../domain/inventory'
import { cashFlow, paidAmount, profitAndLoss, saleBalance } from '../domain/finance'
import { accounts, bills, orderLineTotal, orderProgress, orderState, orderTotal } from '../domain/purchasing'
import { computeBudget, SCENARIOS } from '../domain/budget'
import { againstTarget, dailyGain, feedConversion, feedUse, weighings, type Fcr } from '../domain/growth'
import { eggFeedConversion, eggWeighings } from '../domain/eggs'
import { compareBudget, KINDS } from '../domain/forecast'
import { taskState } from '../domain/tasks'
import { restrictionOf, type Use } from '../domain/health'
import { formatInt, fromMilli, priceOf } from '../domain/units'
import { GROUPS, SECTIONS, type Batch, type Budget, type BudgetLine, type Buyer, type DailyLog, type EggLog, type Farm, type House, type InventoryItem, type BirdMovement, type SiteLayout, type StockMovement, type Sale, type SaleItem, type EggWeight, type Expense, type FarmDocument, type GrowthProfile, type HealthEvent, type HealthPlan, type Payment, type PriceObservation, type PurchaseOrder, type WeatherObservation, type Membership, type Supplier, type Task, type TaskEvent, type Treatment, type WeightSample } from '../domain/schemas'

export interface FarmData {
  farm: Farm; houses: House[]; batches: Batch[]; logs: DailyLog[]; birds: BirdMovement[]; eggs: EggLog[]
  items: InventoryItem[]; stock: StockMovement[]; buyers: Buyer[]; sales: Sale[]; saleItems: SaleItem[]; expenses: Expense[]; payments: Payment[]
  treatments: Treatment[]; healthEvents: HealthEvent[]; plans: HealthPlan[]; weights: WeightSample[]; profiles: GrowthProfile[]
  suppliers: Supplier[]; orders: PurchaseOrder[]
  members: Membership[]; tasks: Task[]; taskEvents: TaskEvent[]; documents: FarmDocument[]; eggWeights: EggWeight[]; layouts: SiteLayout[]; prices: PriceObservation[]; weather: WeatherObservation[]
  budgets: Budget[]; budgetLines: BudgetLine[]; pendingChanges: number
}
export type Cell = string | number | null
/** money and int print with separators; date cells are ISO strings. */
export interface Column { title: string; type: 'text' | 'int' | 'money' | 'qty' | 'date' }
export interface Section { title: string; columns: Column[]; rows: Cell[][]; total?: Cell[]; notes?: string[] }
/** One structure behind the screen, the PDF and the spreadsheet, so they cannot disagree. */
export interface Report { id: ReportId; title: string; farm: Farm; from: string | null; to: string | null; sections: Section[]; notes: string[] }
export const REPORTS = ['operations', 'register', 'mortality', 'growth', 'feed', 'health', 'eggs', 'stock', 'purchases', 'sales', 'pnl', 'batch_pnl', 'budget', 'forecast', 'tasks', 'documents', 'market', 'weather'] as const
export type ReportId = (typeof REPORTS)[number]
export interface ReportRequest { id: ReportId; from: string; to: string; batchId?: string }

const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]))
const sumColumn = (rows: Cell[][], i: number) => rows.reduce((a, r) => a + (typeof r[i] === 'number' ? (r[i] as number) : 0), 0)

/** A number, so spreadsheets can calculate with it; null stays blank. */
const rounded = (n: number | null, decimals: number) => (n === null ? null : Number(n.toFixed(decimals)))

export function buildReport(d: FarmData, req: ReportRequest, t: Translate): Report {
  const { from, to } = req
  const col = (key: Key, type: Column['type'] = 'text'): Column => ({ title: t(key), type })
  const percent = (key: Key): Column => ({ title: `${t(key)} (%)`, type: 'qty' })
  const batches = d.batches.filter((b) => b.status !== 'planned').sort((a, b) => a.code.localeCompare(b.code))
  const birdsOf = (id: string) => d.birds.filter((m) => m.batch_id === id)
  const eggsOf = (id: string) => d.eggs.filter((m) => m.batch_id === id)
  const feedItems = new Set(d.items.filter((i) => i.category === 'feed').map((i) => i.id))
  const feedOf = (id: string, a: string, b: string) => fromMilli(netStock(d.stock.filter((m) => m.batch_id === id && feedItems.has(m.item_id)), ['issue'], a, b))
  const inPeriod = (date: string) => date >= from && date <= to
  let sections: Section[] = []
  const notes: string[] = []

  switch (req.id) {
    case 'operations': {
      const rows = batches.map((b) => {
        const m = birdsOf(b.id)
        const net = (...kinds: BirdMovement['kind'][]) => netBirds(m, kinds, from, to)
        return [b.code, t(`grp.${b.production_group}`), liveBirds(m, addDays(from, -1)), net('placement', 'addition', 'transfer_in'), net('death'), net('cull'), net('sale'), net('transfer_out'),
          net('adjust_in') - net('adjust_out'), liveBirds(m, to), feedOf(b.id, from, to), netEggs(eggsOf(b.id), from, to).total]
      })
      const total: Cell[] = [t('f.total'), '', ...Array.from({ length: 10 }, (_, i) => sumColumn(rows, i + 2))]
      sections = [{ title: t('rep.operations'), rows, total, columns: [col('f.batch'), col('flock.group'), col('rc.opening', 'int'), col('rc.in', 'int'), col('mv.death', 'int'), col('mv.cull', 'int'), col('mv.sale', 'int'), col('rc.out_moved', 'int'), col('rc.adjust', 'int'), col('rc.closing', 'int'), col('rc.feed_kg', 'qty'), col('rc.eggs', 'int')] }]
      break
    }
    case 'register': {
      const rows: Cell[][] = []
      for (const b of batches) {
        const m = birdsOf(b.id)
        const dates = new Set([...m.map((x) => x.event_date), ...d.logs.filter((l) => l.batch_id === b.id).map((l) => l.log_date), ...eggsOf(b.id).map((e) => e.log_date)].filter(inPeriod))
        for (const date of [...dates].sort()) {
          const logs = d.logs.filter((l) => l.batch_id === b.id && l.log_date === date)
          const eggs = netEggs(eggsOf(b.id), date, date)
          rows.push([date, b.code, netBirds(m, ['death'], date, date), netBirds(m, ['cull'], date, date), netBirds(m, ['sale'], date, date), liveBirds(m, date), feedOf(b.id, date, date), eggs.total, eggs.saleable,
            [...new Set(logs.map((l) => t(`water.${l.water_status}`)))].join(', '), logs.flatMap((l) => [l.health_note, l.observations]).filter(Boolean).join(' · ')])
        }
      }
      rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      sections = [{ title: t('rep.register'), rows, columns: [col('f.date', 'date'), col('f.batch'), col('mv.death', 'int'), col('mv.cull', 'int'), col('mv.sale', 'int'), col('rc.closing', 'int'), col('rc.feed_kg', 'qty'), col('rc.eggs', 'int'), col('rc.saleable', 'int'), col('log.water'), col('f.notes')] }]
      break
    }
    case 'mortality': {
      const reversed = new Set(d.birds.map((m) => m.reverses_id))
      sections = [
        { title: t('rep.mortality'), columns: [col('f.batch'), col('mv.death', 'int'), col('rc.base', 'int'), col('rc.percent')],
          rows: batches.map((b) => { const m = mortality(birdsOf(b.id), to); return [b.code, m.deaths, m.denominator, m.percent === null ? null : `${m.percent.toFixed(2)}%`] }),
          notes: [t('flock.mortality_help', { deaths: 'n', total: 'N' }), `${t('f.to')} ${to}`] },
        { title: t('flock.history'), columns: [col('f.date', 'date'), col('f.batch'), col('mv.death', 'int'), col('log.cause'), col('rc.id')],
          rows: d.birds.filter((m) => m.kind === 'death' && !m.reverses_id && !reversed.has(m.id) && inPeriod(m.event_date)).sort((a, b) => a.event_date.localeCompare(b.event_date))
            .map((m) => [m.event_date, byId(d.batches).get(m.batch_id)?.code ?? '', m.quantity, m.suspected_cause, m.id]) },
      ]
      break
    }
    case 'growth': {
      const rows: Cell[][] = []
      for (const b of batches) {
        const all = weighings(b.id, d.weights)
        const profile = d.profiles.find((p) => p.id === b.growth_profile_id)
        all.forEach((w, i) => {
          if (!inPeriod(w.date)) return
          const gain = i > 0 ? dailyGain(b.id, all[i - 1]!, w, d.birds) : null
          const x = againstTarget(b, w, profile)
          rows.push([w.date, b.code, b.hatch_date ? ageInDays(b, w.date) : null, w.birds, rounded(w.averageG / 1000, 3), rounded(gain, 1), rounded(w.uniformity, 0), rounded(w.cv, 1),
            x ? `${(x.low / 1000).toFixed(2)}–${(x.high / 1000).toFixed(2)}` : null, x ? t(`gr.${x.state}`) : null, [...new Set(w.samples.flatMap((s) => [s.scale, s.observer]))].filter(Boolean).join(', '), w.samples.map((s) => s.id).join(' ')])
        })
      }
      rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      const eggs: Cell[][] = batches.flatMap((b) => eggWeighings(b.id, d.eggWeights).filter((w) => inPeriod(w.date)).map((w): Cell[] => [w.date, b.code, w.eggs, rounded(w.averageG, 1), [...new Set(w.samples.map((s) => s.scale))].filter(Boolean).join(', '), w.samples.map((s) => s.id).join(' ')]))
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      const used = d.profiles.filter((p) => batches.some((b) => b.growth_profile_id === p.id))
      sections = [{ title: t('rep.growth'), rows, columns: [col('f.date', 'date'), col('f.batch'), col('gr.age', 'int'), col('gr.birds', 'int'), col('gr.avg_kg', 'qty'), col('gr.gain_col', 'qty'), percent('gr.uniformity'), percent('gr.cv'), col('gr.target_kg'), col('gr.against'), col('gr.scale'), col('rc.id')],
        notes: [t('gr.uniformity_help'), t('gr.gain_note'), ...used.map((p) => `${t('gr.target')}: ${p.name}, ${t(`gr.status.${p.status}`)}. ${t('gr.source')}: ${p.source}`)] },
        { title: t('ew.title'), rows: eggs, columns: [col('f.date', 'date'), col('f.batch'), col('ew.eggs', 'int'), col('ew.average', 'qty'), col('gr.scale'), col('rc.id')] }]
      break
    }
    case 'feed': {
      const use: Cell[][] = []
      const laying: Cell[][] = []
      const fcr: Cell[][] = []
      const line = (code: string, r: Fcr, whole: boolean): Cell[] => [code, r.from, r.to, t(whole ? 'gr.whole' : 'gr.step'), ...(r.ok ? [rounded(r.feedKg, 0), rounded(r.gainKg, 0), rounded(r.fcr, 2), rounded(r.adjusted, 2), r.estimated ? t('gr.fcr_sold') : ''] : [null, null, null, null, `${t('gr.insufficient')} ${fcrReason(r, t)}`])]
      for (const b of batches) {
        const u = feedUse(b.id, d, from, to)
        if (u.kg !== 0) use.push([b.code, u.kg, u.days, rounded(u.perBirdDay, 0), rounded(u.perEgg, 0)])
        if (eggsOf(b.id).length > 0) {
          const r = eggFeedConversion(b.id, d, from, to)
          laying.push(r.ok ? [b.code, r.days, rounded(r.feedKg, 0), rounded(r.eggKg, 0), rounded(r.ratio, 2), ''] : [b.code, null, null, null, null, t(`ew.no.${r.reason}`)])
        }
        const all = weighings(b.id, d.weights).filter((w) => inPeriod(w.date))
        if (all.length < 2) { if (b.status === 'active') fcr.push(line(b.code, { ok: false, from: all[0]?.date ?? null, to: null, reason: 'one_weighing', values: {} }, true)); continue }
        for (let i = 1; all.length > 2 && i < all.length; i++) fcr.push(line(b.code, feedConversion(b.id, d, all[i - 1]!.date, all[i]!.date), false))
        fcr.push(line(b.code, feedConversion(b.id, d, all[0]!.date, all.at(-1)!.date), true))
      }
      sections = [
        { title: t('gr.feed_use'), rows: use, total: [t('f.total'), sumColumn(use, 1), null, null, null], columns: [col('f.batch'), col('rc.feed_kg', 'qty'), col('gr.feed_days', 'int'), col('gr.per_bird', 'int'), col('gr.per_egg', 'int')], notes: [t('gr.feed_use_note')] },
        { title: t('gr.fcr'), rows: fcr, columns: [col('f.batch'), col('f.from', 'date'), col('f.to', 'date'), col('gr.period'), col('gr.feed_kg', 'int'), col('gr.gain_kg', 'int'), col('gr.fcr_live', 'qty'), col('gr.fcr_adjusted', 'qty'), col('f.notes')], notes: [t('gr.def_live'), t('gr.def_adjusted'), t('gr.def_period'), t('gr.fcr_estimate'), ...(d.farm.production_system === 'intensive' ? [] : [t('gr.scavenge')])] },
        { title: t('ew.ratio'), rows: laying, columns: [col('f.batch'), col('ew.days', 'int'), col('gr.feed_kg', 'int'), col('ew.egg_kg', 'int'), col('ew.ratio', 'qty'), col('f.notes')], notes: [t('ew.how')] },
      ]
      break
    }
    case 'health': {
      const code = (id: string) => byId(d.batches).get(id)?.code ?? ''
      const state = (s: 'active' | 'void', reason: string) => (s === 'void' ? `${t('hl.cancelled')}: ${reason}` : '')
      const byDate = (a: Cell[], b: Cell[]) => String(a[0]).localeCompare(String(b[0]))
      sections = [
        { title: t('hl.treatments'), notes: [t('hl.days_basis')],
          columns: [col('f.date', 'date'), col('f.batch'), col('hl.product'), col('f.category'), col('hl.purpose'), col('hl.dose'), col('hl.last_dose', 'date'), col('stock.lot'), col('stock.expiry', 'date'), col('hl.given_by'), col('hl.meat'), col('hl.egg'), col('hl.source'), col('hl.reaction'), col('f.status'), col('rc.id')],
          rows: d.treatments.filter((x) => x.start_date <= to && x.last_date >= from).map((x): Cell[] => [x.start_date, code(x.batch_id), x.product, t(`cat.${x.category}`), x.purpose, x.dose, x.last_date, x.lot, x.expiry_date, x.given_by,
            withdrawalText(x, 'meat', t), withdrawalText(x, 'egg', t), [t(`hl.source.${x.source}`), x.source_ref].filter(Boolean).join(': '), x.reaction, state(x.status, x.void_reason), x.id]).sort(byDate) },
        { title: t('hl.plans'), columns: [col('hl.due', 'date'), col('f.batch'), col('f.name'), col('f.category'), col('hl.protocol'), col('hl.responsible'), col('f.status'), col('hl.done_on', 'date')],
          rows: d.plans.filter((x) => inPeriod(x.due_date) || (x.done_date !== null && inPeriod(x.done_date))).map((x): Cell[] => [x.due_date, code(x.batch_id), x.title, t(`hl.kind.${x.kind}`), x.protocol_ref, x.responsible, t(`hl.plan.${x.status}`), x.done_date]).sort(byDate) },
        { title: t('hl.events'), columns: [col('f.date', 'date'), col('f.batch'), col('f.record'), col('hl.severity'), col('hl.symptoms'), col('hl.affected', 'int'), col('hl.isolated'), col('f.notes'), col('hl.diagnosis'), col('hl.plan_text'), col('hl.professional'), col('f.status')],
          rows: d.healthEvents.filter((x) => inPeriod(x.event_date)).map((x): Cell[] => [x.event_date, code(x.batch_id), t(`hl.event.${x.kind}`), t(`hl.severity.${x.severity}`), x.symptoms.map((s) => t(`sy.${s}`)).join(', '), x.affected_birds, t(x.isolated ? 'f.yes' : 'f.no'), x.notes, x.diagnosis, x.plan, [x.professional, x.credentials].filter(Boolean).join(', '), state(x.status, x.void_reason)]).sort(byDate) },
      ]
      break
    }
    case 'eggs': {
      const rows: Cell[][] = []
      for (const b of batches) for (const date of [...new Set(eggsOf(b.id).map((e) => e.log_date).filter(inPeriod))].sort()) {
        const e = netEggs(eggsOf(b.id), date, date)
        if (e.total === 0) continue
        const birds = liveBirds(birdsOf(b.id), date)
        rows.push([date, b.code, e.total, e.saleable, e.cracked, e.dirty, e.rejected, birds, birds > 0 ? `${((e.total / birds) * 100).toFixed(1)}%` : null])
      }
      sections = [{ title: t('rep.eggs'), rows, total: [t('f.total'), '', ...[2, 3, 4, 5, 6].map((i) => sumColumn(rows, i)), null, null],
        columns: [col('f.date', 'date'), col('f.batch'), col('log.eggs_total', 'int'), col('rc.saleable', 'int'), col('log.cracked', 'int'), col('log.dirty', 'int'), col('log.rejected', 'int'), col('home.live', 'int'), col('rc.percent')], notes: [`${t('rc.percent')} = ${t('log.eggs_total')} ÷ ${t('home.live')}`] }]
      break
    }
    case 'stock': {
      const expenses = byId(d.expenses)
      const rows = d.items.filter((i) => i.active).map((i) => {
        const m = d.stock.filter((x) => x.item_id === i.id)
        const hand = stockOnHand(m, to)
        return [i.name, t(`cat.${i.category}`), t(`unit.${i.base_unit}`), fromMilli(netStock(m, ['opening', 'purchase', 'produce', 'return'], from, to)), fromMilli(netStock(m, ['issue', 'sale', 'wastage', 'expiry'], from, to)), fromMilli(hand), daysOfStock(m, to), fromMilli(i.reorder_level_milli), i.category === 'produce' ? null : valueAt(Math.max(0, hand), averageUnitCost(m, expenses, to))]
      })
      sections = [{ title: t('rep.stock'), rows, columns: [col('rc.item'), col('f.category'), col('f.unit'), col('rc.received', 'qty'), col('rc.used', 'qty'), col('stock.on_hand', 'qty'), col('rc.days_left', 'int'), col('rc.reorder', 'qty'), col('rc.value', 'money')], notes: [t('stock.days_help')] }]
      break
    }
    case 'purchases': {
      const suppliers = byId(d.suppliers)
      const name = (id: string | null) => (id ? suppliers.get(id)?.name ?? '' : t('sup.unnamed'))
      const upTo = { suppliers: d.suppliers, orders: d.orders, expenses: d.expenses.filter((e) => e.expense_date <= to), payments: d.payments.filter((p) => p.payment_date <= to) }
      const owed = accounts(upTo, to).filter((a) => a.owed > 0 || a.advance > 0).sort((a, b) => b.owed - a.owed).map((a): Cell[] => [name(a.supplierId), a.owed, a.overdue, a.oldestDue, a.advance])
      const bought = bills(d.expenses, d.payments, to).filter((b) => inPeriod(b.expense.expense_date) && (b.expense.supplier_id || b.expense.supplier || b.expense.treatment === 'stock')).sort((a, b) => a.expense.expense_date.localeCompare(b.expense.expense_date))
        .map((b): Cell[] => [b.expense.expense_date, b.expense.supplier, b.expense.description, b.expense.order_id ? d.orders.find((o) => o.id === b.expense.order_id)?.order_no ?? '' : '', b.expense.amount_tzs, b.paid, b.balance, b.expense.due_date, b.expense.id])
      const orders = d.orders.filter((o) => inPeriod(o.order_date)).sort((a, b) => a.order_date.localeCompare(b.order_date)).flatMap((o) => orderProgress(o, d).map((p): Cell[] => [o.order_date, o.order_no, name(o.supplier_id), d.items.find((i) => i.id === p.line.item_id)?.name ?? d.batches.find((b) => b.id === p.line.batch_id)?.code ?? '', fromMilli(p.line.quantity_milli), p.line.unit, fromMilli(Math.round((p.received * 1000) / p.line.unit_milli)), orderLineTotal(p.line), t(`po.state.${orderState(o, d)}`), o.id]))
      sections = [
        { title: `${t('po.owed')} (${to})`, rows: owed, total: [t('f.total'), sumColumn(owed, 1), sumColumn(owed, 2), null, sumColumn(owed, 4)], columns: [col('f.supplier'), col('po.owed', 'money'), col('po.overdue', 'money'), col('po.oldest', 'date'), col('po.advance', 'money')] },
        { title: t('sup.purchases'), rows: bought, total: [t('f.total'), '', '', '', sumColumn(bought, 4), sumColumn(bought, 5), sumColumn(bought, 6), null, ''], columns: [col('f.date', 'date'), col('f.supplier'), col('f.description'), col('po.no'), col('rc.total', 'money'), col('rc.paid', 'money'), col('rc.balance', 'money'), col('po.due', 'date'), col('rc.id')], notes: [t('rep.purchases_note', { date: to })] },
        { title: t('po.title'), rows: orders, columns: [col('po.date', 'date'), col('po.no'), col('f.supplier'), col('rc.item'), col('f.quantity', 'qty'), col('f.unit'), col('po.arrived', 'qty'), col('po.ordered_value', 'money'), col('f.status'), col('rc.id')], notes: [t('po.total_note')] },
      ]
      break
    }
    case 'sales': {
      const buyers = byId(d.buyers)
      const rows = d.sales.filter((s) => s.status === 'final' && inPeriod(s.sale_date)).sort((a, b) => a.sale_date.localeCompare(b.sale_date)).map((s) => {
        const lines = d.saleItems.filter((i) => i.sale_id === s.id)
        return [s.sale_date, s.receipt_no, s.buyer_id ? buyers.get(s.buyer_id)?.name ?? '' : t('sale.walk_in'), lines.map((i) => `${fromMilli(i.quantity_milli)} ${i.unit} ${t(`prod.${i.product}`)}`).join(', '), s.total_tzs, paidAmount(d.payments.filter((p) => p.sale_id === s.id)), saleBalance(s, d.payments), s.due_date, s.id] as Cell[]
      })
      sections = [{ title: t('rep.sales'), rows, total: [t('f.total'), '', '', '', sumColumn(rows, 4), sumColumn(rows, 5), sumColumn(rows, 6), null, ''], columns: [col('f.date', 'date'), col('sale.receipt_no'), col('sale.buyer'), col('sale.product'), col('rc.total', 'money'), col('rc.paid', 'money'), col('rc.balance', 'money'), col('sale.due', 'date'), col('rc.id')] }]
      break
    }
    case 'pnl':
    case 'batch_pnl': {
      const p = profitAndLoss(financeData(d), from, to, req.id === 'batch_pnl' ? req.batchId : undefined)
      const two = [col('rc.line'), col('rc.amount', 'money')]
      sections = [
        { title: t('fin.revenue'), columns: two, rows: Object.entries(p.revenueByProduct).map(([k, v]) => [t(`prod.${k}` as Key), v]), total: [t('f.total'), p.revenue] },
        { title: t('fin.costs'), columns: two, rows: Object.entries(p.costs).map(([k, v]) => [t(`ec.${k}` as Key), v]), total: [t('f.total'), p.totalCosts] },
        { title: t('fin.result'), columns: two, rows: [[t('fin.result'), p.result], ...(p.costPerBirdSold !== null ? [[t('fin.per_bird'), p.costPerBirdSold] as Cell[]] : [])] },
      ]
      notes.push(t('fin.actual'), t('fin.basis'))
      if (p.uncostedItems.length) notes.push(t('fin.uncosted', { items: p.uncostedItems.join(', ') }))
      if (req.id === 'batch_pnl' && p.unallocatedCosts) notes.push(t('fin.unallocated', { amount: formatInt(p.unallocatedCosts) }))
      if (req.id === 'pnl') {
        const c = cashFlow(d, from, to)
        sections.push({ title: t('fin.cash'), columns: two, notes: [t('fin.cash_basis')], rows: [[t('fin.received'), c.received], [t('fin.paid_operating'), 0 - c.paidOperating], [t('fin.paid_capital'), 0 - c.paidCapital]], total: [t('fin.net_cash'), c.net] },
          { title: `${t('fin.receivables')} / ${t('fin.payables')} (${to})`, columns: two, rows: [[t('fin.receivables'), c.receivables], [t('fin.payables'), c.payables], [t('fin.advances'), c.advances]] })
      }
      break
    }
    case 'tasks': {
      const who = (id: string | null, key: 'id' | 'user_id') => d.members.find((m) => id && m[key] === id)?.display_name || (key === 'user_id' && id === d.farm.created_by ? t('role.owner') : '')
      const place = (x: Task) => d.houses.find((h) => h.id === x.house_id)?.name ?? t('fin.whole_farm')
      const open = d.tasks.map((x) => ({ x, s: taskState(x, d.taskEvents) })).filter((r) => r.s.open).sort((a, b) => (a.s.due ?? '9').localeCompare(b.s.due ?? '9'))
        .map(({ x, s }): Cell[] => [s.due, x.title, place(x), who(x.assigned_to, 'id'), x.repeat_days, s.done[0]?.event_date ?? null, x.id])
      const done = d.tasks.flatMap((x) => taskState(x, d.taskEvents).done.filter((e) => inPeriod(e.event_date)).map((e): Cell[] => [e.event_date, x.title, place(x), who(e.created_by, 'user_id'), e.note, e.id])).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      sections = [
        { title: t('task.done_title'), rows: done, columns: [col('f.date', 'date'), col('task.one'), col('task.place'), col('task.done_by'), col('f.notes'), col('rc.id')] },
        { title: t('task.open_now'), rows: open, columns: [col('task.due', 'date'), col('task.one'), col('task.place'), col('task.for'), col('task.repeat', 'int'), col('task.last', 'date'), col('rc.id')] },
      ]
      break
    }
    case 'documents': {
      const rows = d.documents.filter((x) => x.status === 'active').sort((a, b) => (a.expiry_date ?? '9').localeCompare(b.expiry_date ?? '9') || b.doc_date.localeCompare(a.doc_date))
        .map((x): Cell[] => [x.title, t(`doc.kind.${x.kind}`), x.doc_date, x.expiry_date, x.linked_table ? t(`doc.link.${x.linked_table}`) : t('fin.whole_farm'), x.notes, x.id])
      sections = [{ title: t('rep.documents'), rows, columns: [col('doc.title'), col('doc.kind'), col('doc.date', 'date'), col('doc.expiry', 'date'), col('doc.about'), col('f.notes'), col('rc.id')], notes: [t('doc.report_note')] }]
      break
    }
    case 'market': {
      const rows = d.prices.filter((p) => p.status !== 'void' && inPeriod(p.observed_on)).sort((a, b) => b.observed_on.localeCompare(a.observed_on) || a.market.localeCompare(b.market))
        .map((p): Cell[] => [p.observed_on, p.market, t(`mk.p.${p.product}`), p.detail, t(`mk.u.${p.unit}`), p.price_tzs, t(`mk.l.${p.level}`), [t(`mk.s.${p.source_kind}`), p.source].filter(Boolean).join(': '), t(`mk.c.${p.confidence}`), p.status === 'checked' ? t('mk.checked', { date: p.checked_on! }) : t('mk.reported'), p.notes, p.id])
      sections = [{ title: t('rep.market'), rows, notes: [t('mk.not_official')], columns: [col('f.date', 'date'), col('mk.market'), col('mk.product'), col('mk.detail'), col('f.unit'), col('mk.price', 'money'), col('mk.level'), col('mk.source'), col('mk.confidence'), col('f.status'), col('f.notes'), col('rc.id')] }]
      break
    }
    case 'weather': {
      const rows = d.weather.filter((w) => w.status === 'active' && inPeriod(w.observed_on)).sort((a, b) => b.observed_on.localeCompare(a.observed_on) || b.observed_time.localeCompare(a.observed_time))
        .map((w): Cell[] => [w.observed_on, w.observed_time, w.house_id ? byId(d.houses).get(w.house_id)?.name ?? '' : t('wx.outdoors'), w.temperature_c, w.humidity_pct, w.rain && t(`wx.rain.${w.rain}`), w.notes, w.id])
      sections = [{ title: t('rep.weather'), rows, notes: [t('wx.report_note')], columns: [col('f.date', 'date'), col('wx.time'), col('wx.where'), col('wx.temp', 'qty'), col('wx.humidity', 'int'), col('wx.rain'), col('f.notes'), col('rc.id')] }]
      break
    }
    case 'forecast': {
      const b = d.budgets.find((x) => x.active)
      if (!b) break
      const c = compareBudget(b, d.budgetLines.filter((l) => l.budget_id === b.id && l.active), d, to)
      const month = (key: 'plan' | 'actual') => (m: (typeof c.months)[number]): Cell[] => [t('bud.month_n', { n: m.n }), m.from, m.to, m[key].in, ...KINDS.map((k) => m[key][k]), m[key].net, key === 'plan' ? m.planTotal : m.actualTotal, key === 'plan' ? '' : m.state === 'now' ? t('fc.unfinished') : '']
      const columns = [col('bud.month'), col('f.from', 'date'), col('f.to', 'date'), col('fc.in', 'money'), ...KINDS.map((k) => col(`fc.${k}`, 'money')), col('fc.net', 'money'), col('fc.total', 'money'), col('f.notes')]
      const row = (label: string, plan: number, actual: number): Cell[] => [label, plan, actual, actual - plan]
      const compared = [col('f.description'), col('fc.plan', 'money'), col('fc.actual', 'money'), col('fc.difference', 'money')]
      sections = [
        { title: t('fc.start_up'), rows: [row(t('fc.start_up_paid'), c.startUp.plan, c.startUp.actual)], columns: compared, notes: [t('fc.start_up_note')] },
        { title: t('fc.finished', { n: c.done?.months ?? 0 }), rows: c.done ? [row(t('fc.in'), c.done.plan.in, c.done.actual.in), ...KINDS.map((k) => row(t(`fc.${k}`), c.done!.plan[k], c.done!.actual[k])), row(t('fc.net'), c.done.plan.net, c.done.actual.net)] : [], columns: compared },
        { title: t('fc.plan'), rows: c.months.map(month('plan')), columns },
        { title: t('fc.actual'), rows: c.months.filter((m) => m.state !== 'ahead').map(month('actual')), columns },
      ]
      notes.push(`${t('nav.budget')}: ${b.name}`, t('fc.note'))
      if (c.empty.length) notes.push(t('fc.empty', { months: c.empty.join(', ') }))
      break
    }
    case 'budget': {
      const b = d.budgets.find((x) => x.active)
      if (b) sections = budgetSections(b, d.budgetLines.filter((l) => l.budget_id === b.id && l.active), t, notes)
      break
    }
  }
  // The comparison always runs from the start of the budget.
  const start = req.id === 'forecast' && d.budgets.find((x) => x.active)?.start_date
  const begins = start && start <= to ? start : from
  if (req.id !== 'budget') {
    notes.push(t('rep.source'))
    if (d.pendingChanges > 0 && !d.farm.is_demo) notes.push(t('rep.source_pending', { n: d.pendingChanges }))
  }
  if (d.farm.is_demo) notes.unshift(t('demo.banner'))
  const batch = req.id === 'batch_pnl' ? d.batches.find((b) => b.id === req.batchId)?.code : undefined
  return { id: req.id, title: t(`rep.${req.id}`) + (batch ? `: ${batch}` : ''), farm: d.farm, from: req.id === 'budget' ? null : begins, to: req.id === 'budget' ? null : to, sections, notes }
}

/** Why feed conversion cannot be calculated, and what would fix it. */
export const fcrReason = (r: Extract<Fcr, { ok: false }>, t: Translate): string => t(`gr.no.${r.reason}`, r.values)
/** "7 days, until 12 Jan 2027", "not entered" or "never allowed", for screens and reports. */
export function withdrawalText(x: Treatment, use: Use, t: Translate, show: (d: string | null) => string = (d) => d ?? ''): string {
  const r = restrictionOf(x, use)
  if (!r) return t('hl.no_wait')
  if (r.rule !== 'days') return t(`hl.rule.${r.rule}`)
  return t('hl.wait', { days: (use === 'meat' ? x.meat_days : x.egg_days) ?? 0, date: show(r.until) })
}
export const financeData = (d: FarmData) => ({ sales: d.sales, saleItems: d.saleItems, expenses: d.expenses, payments: d.payments, items: d.items, stock: d.stock, birds: d.birds })

export const lineLabel = (l: Pick<BudgetLine, 'label' | 'label_key'>, t: Translate) => l.label || (l.label_key ? t(`bl.${l.label_key}` as Key) : '')

function budgetSections(b: Budget, lines: BudgetLine[], t: Translate, notes: string[]): Section[] {
  const r = computeBudget(b.assumptions, lines, b.start_date)
  const a = b.assumptions
  const money = (title: string): Column => ({ title, type: 'money' })
  const text = (title: string): Column => ({ title, type: 'text' })
  notes.push(t('bud.disclaimer'))
  if (r.missingPrices) notes.push(t('bud.missing', { n: r.missingPrices }))
  notes.push(t('bud.assumptions_note'), t('bud.permits_note'))
  const summary: Section = {
    title: `${b.name} · ${t('bud.summary')}`, columns: [text(t('rc.line')), money(t('rc.amount'))],
    rows: [[t('bud.capital'), r.capital], [t('bud.contingency', { n: a.contingency_pct }), r.contingency], [t('bud.preop'), r.preOperating], [t('bud.livestock'), r.livestock], [t('bud.working'), r.workingCapital], [t('bud.reserve', { n: a.reserve_months }), r.reserve]],
    total: [t('bud.total'), r.totalFunding],
    notes: [`${t('bud.monthly')}: TZS ${formatInt(r.monthlyOperating)}`, `${t('bud.first_revenue')}: ${formatDate(r.firstRevenueDate)}`, `${t('bud.break_even')}: ${r.breakEvenMonth ? t('bud.month_n', { n: r.breakEvenMonth }) : t('bud.not_12')}`],
  }
  const scenarios: Section = {
    title: t('bud.scenarios'), columns: [text(t('bud.figure')), ...(['low', 'base', 'high'] as const).map((k) => money(`${t(`scn.${k}`)} (TZS)`))], notes: [t('bud.scenario_note')],
    rows: ([['bud.total', 'totalFunding'], ['bud.working', 'workingCapital'], ['bud.year_result', 'yearOperatingResult']] as const).map(([k, f]) => [t(k), ...(['low', 'base', 'high'] as const).map((s) => computeBudget(a, lines, b.start_date, SCENARIOS[s])[f])]),
  }
  const flow: Section = {
    title: `${t('bud.cashflow')} (${t('bud.forecast')})`, columns: [{ title: t('bud.month'), type: 'int' }, money(`${t('bud.revenue')} (TZS)`), money(`${t('bud.costs')} (TZS)`), money(`${t('bud.net')} (TZS)`), money(`${t('bud.cumulative')} (TZS)`)],
    rows: r.months.map((m, i) => [i + 1, m.revenue, m.costs, m.net, m.cumulative]),
  }
  const plan: Section = {
    title: t('bud.plan'), columns: [text(t('flock.group')), text(t('rc.assumption')), { title: t('rc.figure'), type: 'qty' }, text(t('bud.confidence'))],
    rows: GROUPS.filter((g) => a.groups[g].birds > 0).flatMap((g) => {
      const p = a.groups[g], f = r.groups[g], conf = t(`conf.${p.confidence}`)
      const row = (label: string, value: number): Cell[] => [t(`grp.${g}`), label, value, conf]
      return [row(t('pl.birds'), p.birds), row(t('pl.extra'), p.extra_pct), row(t('pl.chick_price'), p.chick_price_tzs), row(t('pl.space'), p.space_m2_per_bird), row(t('pl.mortality'), p.mortality_pct), row(t('pl.wastage'), p.feed_wastage_pct),
        ...p.feed_phases.flatMap((x, i) => [row(`${x.name} (${x.from_day}-${x.to_day}): ${t('pl.grams')}`, x.g_per_bird_day), row(`${x.name}: ${t('pl.kg_price')}`, x.price_per_kg_tzs), row(`${x.name}: kg, ${t('pl.feed_12')}`, Math.round(f.phases[i]!.kg))]),
        row(t('pl.meat'), p.meat_share_pct), row(t('pl.sale_age'), p.sale_age_days), row(t('pl.bird_price'), p.bird_price_tzs),
        ...(p.meat_share_pct < 100 ? [row(t('pl.lay_start'), p.lay_start_day), row(t('pl.lay_rate'), p.lay_rate_pct), row(t('pl.egg_price'), p.egg_price_tzs)] : [])]
    }),
  }
  const detail = SECTIONS.map((s): Section => {
    const rows = lines.filter((l) => l.section === s).sort((x, y) => x.sort - y.sort).map((l): Cell[] => [
      lineLabel(l, t) + (l.production_group ? ` (${t(`grp.${l.production_group}`)})` : ''), t(`ct.${l.cost_type}`), fromMilli(l.quantity_milli), l.unit, l.confidence === 'missing' ? null : l.unit_price_tzs,
      l.confidence === 'missing' ? null : priceOf(l.quantity_milli, l.unit_price_tzs), t(`conf.${l.confidence}`), l.source, l.quote_date, l.notes])
    return { title: t(`sec.${s}`), rows, total: [t('f.total'), '', null, '', null, sumColumn(rows, 5), '', '', null, ''],
      columns: [text(t('bud.line')), text(t('bud.cost_type')), { title: t('f.quantity'), type: 'qty' }, text(t('f.unit')), money(t('f.price')), money(t('rc.total')), text(t('bud.confidence')), text(t('bud.source')), { title: t('bud.quote_date'), type: 'date' }, text(t('f.notes'))] }
  })
  return [summary, scenarios, flow, plan, ...detail]
}

export interface ReceiptData { farm: Farm; sale: Sale; lines: SaleItem[]; buyer: Buyer | null; payments: Payment[] }
/** Customer-facing: contains no batch codes, costs or internal notes. */
/** What the supplier needs, and nothing else about the farm. */
export function orderText(o: PurchaseOrder, s: Supplier, d: Pick<FarmData, 'farm' | 'items' | 'batches'>, t: Translate, lang: 'en' | 'sw'): string {
  const { total, unpriced } = orderTotal(o.lines)
  const what = (id: string | null, batch: string | null) => { const b = d.batches.find((x) => x.id === batch); return b ? [t('po.chicks'), t(`grp.${b.production_group}`), b.breed].filter(Boolean).join(' ') : d.items.find((i) => i.id === id)?.name ?? '' }
  return [
    d.farm.name, d.farm.is_demo ? t('demo.banner') : null, `${t('po.one')} ${o.order_no}${o.status === 'draft' ? ` (${t('po.state.draft')})` : ''}`, formatDate(o.order_date, lang), `${t('f.supplier')}: ${s.name}`, '',
    ...o.lines.map((l) => `${fromMilli(l.quantity_milli)} ${l.unit}${l.unit_milli === 1000 || !l.item_id ? '' : ` (${fromMilli(l.unit_milli)} ${t(`unit.${d.items.find((i) => i.id === l.item_id)?.base_unit ?? 'kg'}`)})`} ${what(l.item_id, l.batch_id)}${l.unit_price_tzs === null ? '' : ` x ${formatInt(l.unit_price_tzs)} = ${formatInt(orderLineTotal(l)!)}`}`), '',
    total > 0 ? `${t('po.total')}: TZS ${formatInt(total)}` : null, unpriced > 0 ? t('po.ask_price') : null,
    o.expected_date ? `${t('po.expected')}: ${formatDate(o.expected_date, lang)}` : null, o.terms ? `${t('po.terms')}: ${o.terms}` : null, o.notes || null,
  ].filter((x): x is string => x !== null).join('\n')
}
export function receiptText(r: ReceiptData, t: Translate, lang: 'en' | 'sw'): string {
  const paid = paidAmount(r.payments)
  return [
    r.farm.name, r.farm.is_demo ? t('demo.banner') : null, `${t('sale.receipt')} ${r.sale.receipt_no}`, formatDate(r.sale.sale_date, lang), r.sale.status === 'void' ? t('sale.voided').toUpperCase() : null,
    r.buyer ? `${t('sale.buyer')}: ${r.buyer.name}` : null, '',
    ...r.lines.map((l) => `${fromMilli(l.quantity_milli)} ${l.unit} ${l.description || t(`prod.${l.product}`)} x ${formatInt(l.unit_price_tzs)}${l.discount_tzs ? ` - ${formatInt(l.discount_tzs)}` : ''} = ${formatInt(l.line_total_tzs)}`),
    r.sale.charges_tzs ? `${t('prod.charges')}: ${formatInt(r.sale.charges_tzs)}` : null, '',
    `${t('sale.total')}: TZS ${formatInt(r.sale.total_tzs)}`, `${t('sale.paid_status')}: TZS ${formatInt(paid)}`,
    r.sale.status === 'final' && r.sale.total_tzs > paid ? `${t('sale.balance')}: TZS ${formatInt(r.sale.total_tzs - paid)}${r.sale.due_date ? ` (${formatDate(r.sale.due_date, lang)})` : ''}` : null, '', t('sale.thanks'),
  ].filter((x): x is string => x !== null).join('\n')
}
