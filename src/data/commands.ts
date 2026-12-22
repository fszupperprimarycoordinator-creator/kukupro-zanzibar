import { db, newId, perform, type Actor, type Fields, type Work } from './db'
import { AppError } from '../domain/errors'
import { defaultAssumptions, defaultLines, resizedLines } from '../domain/budget'
import { today } from '../domain/dates'
import { firstNegativeDate, liveBirds, saleableEggs } from '../domain/flock'
import { invoiceTotal, lineTotal, saleBalance, paidAmount } from '../domain/finance'
import { stockOnHand } from '../domain/inventory'
import { formatQty, toMilli } from '../domain/units'
import { GROUPS, type Batch, type BirdMovement, type EggLog, type Expense, type Group, type Payment, type Sale, type StockMovement } from '../domain/schemas'

// ---------------------------------------------------------------- helpers

async function farmToday(actor: Actor): Promise<string> {
  return today((await db.farms.get(actor.farmId))?.timezone)
}
async function notFuture(actor: Actor, date: string): Promise<void> {
  if (date > (await farmToday(actor))) throw new AppError('future_date')
}
function needReason(reason: string): string {
  if (!reason.trim()) throw new AppError('reason_required')
  return reason.trim()
}
type NewBird = Pick<Fields<'bird_movements'>, 'batch_id' | 'kind' | 'quantity' | 'event_date'> & Partial<Fields<'bird_movements'>>
/** Adds bird movements after checking that no batch ever goes below zero, on any date. */
async function addBirds(w: Work, rows: NewBird[]): Promise<BirdMovement[]> {
  const added = rows.map((r) => w.insert('bird_movements', {
    log_id: null, sale_id: null, related_batch_id: null, suspected_cause: '', notes: '', reverses_id: null, ...r,
  }))
  for (const batchId of new Set(added.map((m) => m.batch_id))) {
    const existing = await db.bird_movements.where('batch_id').equals(batchId).toArray()
    const date = firstNegativeDate([...existing, ...added.filter((m) => m.batch_id === batchId)])
    if (date) throw new AppError('negative_birds', { available: Math.max(0, liveBirds(existing, date)), date })
  }
  return added
}
type NewStock = Pick<Fields<'inventory_movements'>, 'item_id' | 'kind' | 'quantity_milli' | 'event_date'> & Partial<Fields<'inventory_movements'>>
function addStock(w: Work, r: NewStock): StockMovement {
  return w.insert('inventory_movements', {
    entered_quantity: '', entered_unit: '', batch_id: null, log_id: null, sale_id: null, egg_log_id: null, expense_id: null,
    lot: '', expiry_date: null, notes: '', reverses_id: null, ...r,
  })
}
async function eggItem(farmId: string) {
  return (await db.inventory_items.where('farm_id').equals(farmId).toArray()).find((i) => i.category === 'produce' && i.base_unit === 'egg')
}
async function activeBatch(id: string): Promise<Batch> {
  const b = await db.flock_batches.get(id)
  if (!b) throw new AppError('not_found')
  if (b.status !== 'active') throw new AppError('batch_not_active')
  return b
}

// ---------------------------------------------------------------- farm set-up

export interface FarmDraft extends Omit<Fields<'farms'>, 'timezone' | 'currency' | 'mortality_alert_pct' | 'is_demo'> {
  birds: Record<Group, number>
  houseNames: Record<Group, string>
  labels: { eggs: string; feeds: string[]; budget: string; bag: string; tray: string }
}
/** Creates the farm with one house and one planned batch per group, stock items and a draft budget, in one action. */
export async function createFarm(userId: string, d: FarmDraft, options: { demo?: boolean } = {}): Promise<string> {
  const farmId = newId()
  const { birds, houseNames, labels, ...farm } = d
  if (GROUPS.every((g) => birds[g] === 0)) throw new AppError('no_birds_planned')
  await perform({ userId, farmId }, 'create_farm', async (w) => {
    w.insert('farms', { ...farm, timezone: 'Africa/Dar_es_Salaam', currency: 'TZS', mortality_alert_pct: 0.5, is_demo: options.demo ?? false }, farmId)
    const year = (farm.planned_start ?? today()).slice(2, 4)
    const assumptions = defaultAssumptions(birds)
    for (const g of GROUPS) {
      if (birds[g] === 0) continue
      const house = w.insert('houses', { name: houseNames[g], production_group: g, floor_area_m2: null, capacity: null, allow_multiple_batches: false, notes: '', active: true })
      w.insert('flock_batches', {
        code: `${g.slice(0, 3).toUpperCase()}-${year}-01`, house_id: house.id, production_group: g, breed: '', supplier: '', source_ref: '',
        hatch_date: null, arrival_date: farm.planned_start, birds_ordered: birds[g], extra_birds: 0, males: null, females: null,
        status: 'planned', planned_output_date: null, notes: '',
      })
    }
    for (const name of labels.feeds) {
      w.insert('inventory_items', { name, category: 'feed', base_unit: 'kg', pack_name: labels.bag, pack_size_milli: toMilli(50), reorder_level_milli: 0, active: true })
    }
    w.insert('inventory_items', { name: labels.eggs, category: 'produce', base_unit: 'egg', pack_name: labels.tray, pack_size_milli: toMilli(30), reorder_level_milli: 0, active: true })
    const budget = w.insert('budget_versions', { name: labels.budget, start_date: farm.planned_start ?? today(), assumptions, active: true })
    defaultLines(assumptions).forEach((l, i) => w.insert('budget_line_items', {
      ...l, budget_id: budget.id, label: '', unit_price_tzs: 0, confidence: 'missing', source: '', quote_date: null, sort: i, active: true,
    }))
  })
  return farmId
}
export const updateFarm = (a: Actor, changes: Partial<Fields<'farms'>>) => perform(a, 'edit_farm', async (w) => {
  const before = await db.farms.get(a.farmId)
  if (!before) throw new AppError('not_found')
  w.update('farms', before, changes)
})

export const saveHouse = (a: Actor, id: string | null, f: Fields<'houses'>) => perform(a, 'save_house', async (w) => {
  if (!id) return w.insert('houses', f).id
  const before = await db.houses.get(id)
  if (!before) throw new AppError('not_found')
  if (!f.active && (await db.flock_batches.where('farm_id').equals(a.farmId).toArray()).some((b) => b.house_id === id && b.status === 'active')) throw new AppError('house_in_use')
  w.update('houses', before, f)
  return id
})

// ---------------------------------------------------------------- flocks

export const saveBatch = (a: Actor, id: string | null, f: Omit<Fields<'flock_batches'>, 'status'>) => perform(a, 'save_batch', async (w) => {
  const clash = (await db.flock_batches.where('farm_id').equals(a.farmId).toArray()).some((b) => b.id !== id && b.code.toLowerCase() === f.code.trim().toLowerCase())
  if (clash) throw new AppError('code_in_use')
  if (!id) return w.insert('flock_batches', { ...f, status: 'planned' }).id
  const before = await db.flock_batches.get(id)
  if (!before) throw new AppError('not_found')
  if (before.status === 'active' && before.house_id !== f.house_id) await checkHouse(f.house_id, 0, id)
  w.update('flock_batches', before, f)
  return id
})

async function checkHouse(houseId: string, extraBirds: number, batchId: string): Promise<void> {
  const house = await db.houses.get(houseId)
  if (!house) throw new AppError('not_found')
  const others = (await db.flock_batches.where('farm_id').equals(house.farm_id).toArray()).filter((b) => b.house_id === houseId && b.id !== batchId && b.status === 'active')
  if (others.length && !house.allow_multiple_batches) throw new AppError('house_occupied', { batch: others[0]!.code })
  if (house.capacity !== null) {
    let birds = extraBirds
    for (const b of [...others.map((o) => o.id), batchId]) birds += liveBirds(await db.bird_movements.where('batch_id').equals(b).toArray())
    if (birds > house.capacity) throw new AppError('over_capacity', { birds, capacity: house.capacity })
  }
}

export interface ArrivalInput {
  batchId: string; date: string; received: number; hatchDate: string | null
  chickCost: number; transportCost: number; paid: boolean; method: Payment['method']
}
/** Confirms birds actually received; this, not the planned number, opens the live count. */
export const recordArrival = (a: Actor, i: ArrivalInput) => perform(a, 'record_arrival', async (w) => {
  const b = await db.flock_batches.get(i.batchId)
  if (!b) throw new AppError('not_found')
  if (b.status !== 'planned') throw new AppError('already_arrived')
  await notFuture(a, i.date)
  if (i.hatchDate && i.hatchDate > i.date) throw new AppError('hatch_after_arrival')
  await checkHouse(b.house_id, i.received, b.id)
  w.update('flock_batches', b, { status: 'active', arrival_date: i.date, hatch_date: i.hatchDate })
  await addBirds(w, [{ batch_id: b.id, kind: 'placement', quantity: i.received, event_date: i.date }])
  for (const [category, amount] of [['chicks', i.chickCost], ['transport', i.transportCost]] as const) {
    if (amount > 0) addExpenseRows(w, { expense_date: i.date, category, description: b.code, supplier: b.supplier, amount_tzs: amount, batch_id: b.id, treatment: 'operating' }, i.paid, i.method)
  }
})

export const closeBatch = (a: Actor, batchId: string) => perform(a, 'close_batch', async (w) => {
  const b = await activeBatch(batchId)
  const birds = liveBirds(await db.bird_movements.where('batch_id').equals(batchId).toArray())
  if (birds > 0) throw new AppError('birds_remaining', { birds })
  w.update('flock_batches', b, { status: 'closed' })
})

export const transferBirds = (a: Actor, i: { from: string; to: string; quantity: number; date: string; notes: string }) => perform(a, 'transfer_birds', async (w) => {
  if (i.from === i.to) throw new AppError('same_batch')
  await notFuture(a, i.date)
  await activeBatch(i.from)
  const to = await activeBatch(i.to)
  await checkHouse(to.house_id, i.quantity, to.id)
  await addBirds(w, [
    { batch_id: i.from, kind: 'transfer_out', quantity: i.quantity, event_date: i.date, related_batch_id: i.to, notes: i.notes },
    { batch_id: i.to, kind: 'transfer_in', quantity: i.quantity, event_date: i.date, related_batch_id: i.from, notes: i.notes },
  ])
})

/** Sets the count to what was physically counted, as a visible adjustment with a reason. */
export const adjustBirdCount = (a: Actor, i: { batchId: string; counted: number; reason: string }) => perform(a, 'adjust_birds', async (w) => {
  const reason = needReason(i.reason)
  await activeBatch(i.batchId)
  const current = liveBirds(await db.bird_movements.where('batch_id').equals(i.batchId).toArray())
  if (current === i.counted) throw new AppError('no_difference')
  const [m] = await addBirds(w, [{ batch_id: i.batchId, kind: i.counted > current ? 'adjust_in' : 'adjust_out', quantity: Math.abs(i.counted - current), event_date: await farmToday(a), notes: reason }])
  w.audit('adjust_birds', 'bird_movements', m!.id, reason, { live: current }, { live: i.counted })
})

const reverseBirdRow = (m: BirdMovement, notes: string): NewBird => ({
  batch_id: m.batch_id, kind: m.kind, quantity: m.quantity, event_date: m.event_date, log_id: m.log_id, sale_id: m.sale_id,
  related_batch_id: m.related_batch_id, notes, reverses_id: m.id,
})
export const reverseBirds = (a: Actor, id: string, reasonText: string) => perform(a, 'correct_birds', async (w) => {
  const reason = needReason(reasonText)
  const m = await db.bird_movements.get(id)
  if (!m || m.reverses_id) throw new AppError('not_found')
  if (m.sale_id) throw new AppError('void_the_sale')
  if (m.kind === 'placement') throw new AppError('use_adjustment')
  const all = await db.bird_movements.where('farm_id').equals(a.farmId).toArray()
  const isReversed = (x: BirdMovement) => all.some((y) => y.reverses_id === x.id)
  if (isReversed(m)) throw new AppError('already_corrected')
  const rows = [m]
  if (m.kind === 'transfer_in' || m.kind === 'transfer_out') {
    // Both halves of a transfer were saved together; they must be undone together.
    const twin = all.find((x) => x.id !== m.id && !x.reverses_id && x.created_at === m.created_at && x.batch_id === m.related_batch_id && x.related_batch_id === m.batch_id && x.quantity === m.quantity && !isReversed(x))
    if (!twin) throw new AppError('not_found')
    rows.push(twin)
  }
  await addBirds(w, rows.map((r) => reverseBirdRow(r, reason)))
  w.audit('correct_birds', 'bird_movements', m.id, reason, m, null)
})

// ---------------------------------------------------------------- daily log

export interface DailyLogInput {
  id: string; batchId: string; date: string
  deaths: number; suspectedCause: string; culls: number
  feeds: { itemId: string; quantityMilli: number; entered: string; unit: string }[]
  water: Fields<'daily_flock_logs'>['water_status']; waterLitres: number | null
  eggs: { total: number; cracked: number; dirty: number; rejected: number } | null
  observations: string; healthNote: string
}
/** Saves a round. A second round on the same day adds to the first; it never replaces it. */
export const saveDailyLog = (a: Actor, i: DailyLogInput) => perform(a, 'daily_log', async (w) => {
  // The id is created with the form, so a repeated tap on Save changes nothing.
  if (await db.daily_flock_logs.get(i.id)) return
  await notFuture(a, i.date)
  await activeBatch(i.batchId)
  const log = w.insert('daily_flock_logs', {
    batch_id: i.batchId, log_date: i.date, water_status: i.water, water_litres: i.waterLitres, observations: i.observations, health_note: i.healthNote,
  }, i.id)
  const birds: NewBird[] = []
  if (i.deaths > 0) birds.push({ batch_id: i.batchId, kind: 'death', quantity: i.deaths, event_date: i.date, log_id: log.id, suspected_cause: i.suspectedCause })
  if (i.culls > 0) birds.push({ batch_id: i.batchId, kind: 'cull', quantity: i.culls, event_date: i.date, log_id: log.id })
  await addBirds(w, birds)
  for (const f of i.feeds) {
    addStock(w, { item_id: f.itemId, kind: 'issue', quantity_milli: f.quantityMilli, event_date: i.date, entered_quantity: f.entered, entered_unit: f.unit, batch_id: i.batchId, log_id: log.id })
  }
  if (i.eggs && i.eggs.total > 0) {
    const egg = w.insert('egg_production_logs', { batch_id: i.batchId, log_id: log.id, log_date: i.date, ...i.eggs, reverses_id: null })
    const saleable = saleableEggs(egg)
    const item = await eggItem(a.farmId)
    if (saleable > 0 && item) {
      addStock(w, { item_id: item.id, kind: 'produce', quantity_milli: toMilli(saleable), event_date: i.date, entered_quantity: String(saleable), entered_unit: 'egg', batch_id: i.batchId, log_id: log.id, egg_log_id: egg.id })
    }
  }
})

export const reverseEggs = (a: Actor, id: string, reasonText: string) => perform(a, 'correct_eggs', async (w) => {
  const reason = needReason(reasonText)
  const e = await db.egg_production_logs.get(id)
  if (!e || e.reverses_id) throw new AppError('not_found')
  const all = await db.egg_production_logs.where('farm_id').equals(a.farmId).toArray()
  if (all.some((x: EggLog) => x.reverses_id === id)) throw new AppError('already_corrected')
  w.insert('egg_production_logs', { batch_id: e.batch_id, log_id: e.log_id, log_date: e.log_date, total: e.total, cracked: e.cracked, dirty: e.dirty, rejected: e.rejected, reverses_id: e.id })
  for (const m of (await db.inventory_movements.where('farm_id').equals(a.farmId).toArray()).filter((x) => x.egg_log_id === id && !x.reverses_id)) reverseStockRow(w, m, reason)
  w.audit('correct_eggs', 'egg_production_logs', e.id, reason, e, null)
})

// ---------------------------------------------------------------- inventory

function reverseStockRow(w: Work, m: StockMovement, notes: string): void {
  addStock(w, {
    item_id: m.item_id, kind: m.kind, quantity_milli: m.quantity_milli, event_date: m.event_date, entered_quantity: m.entered_quantity, entered_unit: m.entered_unit,
    batch_id: m.batch_id, log_id: m.log_id, sale_id: m.sale_id, egg_log_id: m.egg_log_id, expense_id: m.expense_id, lot: m.lot, expiry_date: m.expiry_date, notes, reverses_id: m.id,
  })
}
export const saveItem = (a: Actor, id: string | null, f: Fields<'inventory_items'>) => perform(a, 'save_item', async (w) => {
  if (!id) return w.insert('inventory_items', f).id
  const before = await db.inventory_items.get(id)
  if (!before) throw new AppError('not_found')
  if (before.base_unit !== f.base_unit && (await db.inventory_movements.where('item_id').equals(id).count()) > 0) throw new AppError('unit_locked')
  w.update('inventory_items', before, f)
  return id
})

export interface StockInput {
  itemId: string; kind: 'opening' | 'purchase' | 'return' | 'issue' | 'wastage' | 'expiry'
  quantityMilli: number; entered: string; unit: string; date: string; batchId: string | null
  /** Total paid for this quantity; null = not known. */
  cost: number | null; supplier: string; paid: boolean; method: Payment['method']
  lot: string; expiryDate: string | null; notes: string
}
export const recordStock = (a: Actor, i: StockInput) => perform(a, 'stock_movement', async (w) => {
  await notFuture(a, i.date)
  const item = await db.inventory_items.get(i.itemId)
  if (!item) throw new AppError('not_found')
  let expenseId: string | null = null
  if (i.cost !== null && i.cost > 0 && (i.kind === 'purchase' || i.kind === 'opening')) {
    const category: Expense['category'] = item.category === 'feed' ? 'feed' : item.category === 'packaging' ? 'packaging' : item.category === 'medicine' || item.category === 'vaccine' ? 'health' : 'other'
    expenseId = addExpenseRows(w, {
      expense_date: i.date, category, description: `${item.name}: ${formatQty(i.quantityMilli)} ${item.base_unit}`, supplier: i.supplier, amount_tzs: i.cost, batch_id: null,
      treatment: i.kind === 'purchase' ? 'stock' : 'opening_stock',
    }, i.kind === 'purchase' && i.paid, i.method).id
  }
  addStock(w, { item_id: i.itemId, kind: i.kind, quantity_milli: i.quantityMilli, event_date: i.date, entered_quantity: i.entered, entered_unit: i.unit, batch_id: i.batchId, expense_id: expenseId, lot: i.lot, expiry_date: i.expiryDate, notes: i.notes })
})

export const adjustStock = (a: Actor, i: { itemId: string; countedMilli: number; reason: string }) => perform(a, 'adjust_stock', async (w) => {
  const reason = needReason(i.reason)
  const current = stockOnHand(await db.inventory_movements.where('item_id').equals(i.itemId).toArray())
  if (current === i.countedMilli) throw new AppError('no_difference')
  const m = addStock(w, { item_id: i.itemId, kind: i.countedMilli > current ? 'adjust_in' : 'adjust_out', quantity_milli: Math.abs(i.countedMilli - current), event_date: await farmToday(a), notes: reason })
  w.audit('adjust_stock', 'inventory_movements', m.id, reason, { quantity_milli: current }, { quantity_milli: i.countedMilli })
})

export const reverseStock = (a: Actor, id: string, reasonText: string) => perform(a, 'correct_stock', async (w) => {
  const reason = needReason(reasonText)
  const m = await db.inventory_movements.get(id)
  if (!m || m.reverses_id) throw new AppError('not_found')
  if (m.sale_id) throw new AppError('void_the_sale')
  if (m.egg_log_id) throw new AppError('correct_the_eggs')
  if ((await db.inventory_movements.where('item_id').equals(m.item_id).toArray()).some((x) => x.reverses_id === id)) throw new AppError('already_corrected')
  reverseStockRow(w, m, reason)
  if (m.expense_id) await reverseExpenseRows(w, m.expense_id)
  w.audit('correct_stock', 'inventory_movements', m.id, reason, m, null)
})

// ---------------------------------------------------------------- expenses and payments

type NewExpense = Omit<Fields<'expenses'>, 'reverses_id'>
function addPaymentRow(w: Work, p: Partial<Fields<'payments'>> & Pick<Payment, 'direction' | 'amount_tzs' | 'payment_date' | 'method'>): Payment {
  return w.insert('payments', { sale_id: null, expense_id: null, reference: '', reverses_id: null, ...p })
}
function addExpenseRows(w: Work, e: NewExpense, paid: boolean, method: Payment['method']): Expense {
  const row = w.insert('expenses', { ...e, reverses_id: null })
  if (paid) addPaymentRow(w, { direction: 'out', expense_id: row.id, amount_tzs: e.amount_tzs, payment_date: e.expense_date, method })
  return row
}
async function reversePayments(w: Work, payments: Payment[], date: string): Promise<void> {
  const reversed = new Set(payments.map((p) => p.reverses_id))
  for (const p of payments.filter((x) => !x.reverses_id && !reversed.has(x.id))) {
    addPaymentRow(w, { direction: p.direction, sale_id: p.sale_id, expense_id: p.expense_id, amount_tzs: p.amount_tzs, payment_date: date, method: p.method, reference: p.reference, reverses_id: p.id })
  }
}
async function reverseExpenseRows(w: Work, id: string): Promise<void> {
  const e = await db.expenses.get(id)
  if (!e || e.reverses_id) throw new AppError('not_found')
  if ((await db.expenses.where('farm_id').equals(w.actor.farmId).toArray()).some((x) => x.reverses_id === id)) throw new AppError('already_corrected')
  w.insert('expenses', { expense_date: e.expense_date, category: e.category, description: e.description, supplier: e.supplier, amount_tzs: e.amount_tzs, batch_id: e.batch_id, treatment: e.treatment, reverses_id: e.id })
  await reversePayments(w, await db.payments.where('expense_id').equals(id).toArray(), await farmToday(w.actor))
}
export const addExpense = (a: Actor, e: NewExpense, paid: boolean, method: Payment['method']) => perform(a, 'expense', async (w) => {
  await notFuture(a, e.expense_date)
  if (e.amount_tzs <= 0) throw new AppError('amount_required')
  return addExpenseRows(w, e, paid, method).id
})
export const reverseExpense = (a: Actor, id: string, reasonText: string) => perform(a, 'correct_expense', async (w) => {
  const reason = needReason(reasonText)
  if ((await db.inventory_movements.where('farm_id').equals(a.farmId).toArray()).some((m) => m.expense_id === id)) throw new AppError('correct_the_stock')
  await reverseExpenseRows(w, id)
  w.audit('correct_expense', 'expenses', id, reason, await db.expenses.get(id), null)
})
export const payExpense = (a: Actor, id: string, amount: number, date: string, method: Payment['method']) => perform(a, 'payment', async (w) => {
  await notFuture(a, date)
  const e = await db.expenses.get(id)
  if (!e) throw new AppError('not_found')
  const balance = e.amount_tzs - paidAmount(await db.payments.where('expense_id').equals(id).toArray())
  if (amount <= 0 || amount > balance) throw new AppError('payment_too_big', { balance })
  addPaymentRow(w, { direction: 'out', expense_id: id, amount_tzs: amount, payment_date: date, method })
})

// ---------------------------------------------------------------- sales

export interface SaleLineInput {
  product: Fields<'sale_items'>['product']; description: string; batchId: string | null
  quantityMilli: number; unit: string; eggsPerUnit: number | null; birds: number; unitPrice: number; discount: number
}
export interface SaleInput {
  id: string; buyerId: string | null; date: string; dueDate: string | null; lines: SaleLineInput[]
  charges: number; paid: number; method: Payment['method']; reference: string; delivery: string; notes: string
}
const BIRD_PRODUCTS = new Set(['live_bird', 'dressed_bird', 'spent_hen'])
export function receiptNumber(id: string, date: string): string {
  return `${date.slice(2).replaceAll('-', '')}-${id.slice(0, 6).toUpperCase()}`
}
/** Saves the sale, takes birds and eggs out of stock, and records any money received, together. */
export const createSale = (a: Actor, i: SaleInput) => perform(a, 'sale', async (w) => {
  if (await db.sales.get(i.id)) return i.id
  await notFuture(a, i.date)
  if (i.lines.length === 0) throw new AppError('sale_empty')
  const totals = i.lines.map((l) => {
    const t = lineTotal(l.quantityMilli, l.unitPrice, l.discount)
    if (t < 0) throw new AppError('discount_too_big')
    return t
  })
  const total = invoiceTotal(totals, i.charges)
  if (i.paid > total) throw new AppError('payment_too_big', { balance: total })
  if (i.paid < total && !i.buyerId) throw new AppError('credit_needs_buyer')
  w.insert('sales', { receipt_no: receiptNumber(i.id, i.date), buyer_id: i.buyerId, sale_date: i.date, due_date: i.dueDate, charges_tzs: i.charges, total_tzs: total, delivery: i.delivery, notes: i.notes, status: 'final', void_reason: '' }, i.id)
  const birds: NewBird[] = []
  const eggs = await eggItem(a.farmId)
  let eggsNeeded = 0
  for (const [n, l] of i.lines.entries()) {
    const isBird = BIRD_PRODUCTS.has(l.product)
    if (isBird && (!l.batchId || l.birds < 1)) throw new AppError('bird_sale_needs_batch')
    if (l.product === 'eggs' && (!l.eggsPerUnit || !eggs)) throw new AppError('eggs_per_unit')
    if (isBird) await activeBatch(l.batchId!)
    w.insert('sale_items', {
      sale_id: i.id, product: l.product, description: l.description, batch_id: l.batchId, item_id: l.product === 'eggs' ? eggs!.id : null,
      quantity_milli: l.quantityMilli, unit: l.unit, eggs_per_unit: l.product === 'eggs' ? l.eggsPerUnit : null, birds: isBird ? l.birds : 0,
      unit_price_tzs: l.unitPrice, discount_tzs: l.discount, line_total_tzs: totals[n]!,
    })
    if (isBird) birds.push({ batch_id: l.batchId!, kind: 'sale', quantity: l.birds, event_date: i.date, sale_id: i.id })
    if (l.product === 'eggs') {
      const eggMilli = l.quantityMilli * l.eggsPerUnit!
      eggsNeeded += eggMilli
      addStock(w, { item_id: eggs!.id, kind: 'sale', quantity_milli: eggMilli, event_date: i.date, entered_quantity: formatQty(l.quantityMilli), entered_unit: l.unit, sale_id: i.id, batch_id: l.batchId })
    }
  }
  if (eggsNeeded > 0) {
    const available = stockOnHand(await db.inventory_movements.where('item_id').equals(eggs!.id).toArray())
    if (eggsNeeded > available) throw new AppError('not_enough_eggs', { available: formatQty(Math.max(0, available)) })
  }
  await addBirds(w, birds)
  if (i.paid > 0) addPaymentRow(w, { direction: 'in', sale_id: i.id, amount_tzs: i.paid, payment_date: i.date, method: i.method, reference: i.reference })
  return i.id
})

export const payForSale = (a: Actor, saleId: string, amount: number, date: string, method: Payment['method'], reference: string) => perform(a, 'payment', async (w) => {
  await notFuture(a, date)
  const sale = await db.sales.get(saleId)
  if (!sale) throw new AppError('not_found')
  const balance = saleBalance(sale, await db.payments.where('sale_id').equals(saleId).toArray())
  if (amount <= 0 || amount > balance) throw new AppError('payment_too_big', { balance })
  addPaymentRow(w, { direction: 'in', sale_id: saleId, amount_tzs: amount, payment_date: date, method, reference })
})

/** Cancels a sale: birds and eggs return to stock and money received is recorded as refunded today. */
export const voidSale = (a: Actor, saleId: string, reasonText: string) => perform(a, 'void_sale', async (w) => {
  const reason = needReason(reasonText)
  const sale: Sale | undefined = await db.sales.get(saleId)
  if (!sale) throw new AppError('not_found')
  if (sale.status === 'void') throw new AppError('already_corrected')
  w.update('sales', sale, { status: 'void', void_reason: reason })
  const birds = await db.bird_movements.where('sale_id').equals(saleId).toArray()
  await addBirds(w, birds.filter((m) => !m.reverses_id).map((m) => reverseBirdRow(m, reason)))
  for (const m of (await db.inventory_movements.where('sale_id').equals(saleId).toArray()).filter((x) => !x.reverses_id)) reverseStockRow(w, m, reason)
  await reversePayments(w, await db.payments.where('sale_id').equals(saleId).toArray(), await farmToday(a))
  w.audit('void_sale', 'sales', saleId, reason, { status: 'final' }, { status: 'void' })
})

export const saveBuyer = (a: Actor, id: string | null, f: Fields<'buyers'>) => perform(a, 'save_buyer', async (w) => {
  if (!id) return w.insert('buyers', f).id
  const before = await db.buyers.get(id)
  if (!before) throw new AppError('not_found')
  w.update('buyers', before, f)
  return id
})

// ---------------------------------------------------------------- budget and team

export const saveBudget = (a: Actor, id: string, changes: Partial<Fields<'budget_versions'>>) => perform(a, 'edit_budget', async (w) => {
  const before = await db.budget_versions.get(id)
  if (!before) throw new AppError('not_found')
  w.update('budget_versions', before, changes)
  if (changes.assumptions) {
    const lines = (await db.budget_line_items.where('farm_id').equals(a.farmId).toArray()).filter((l) => l.budget_id === id)
    for (const r of resizedLines(before.assumptions, changes.assumptions, lines)) w.update('budget_line_items', r.line, { quantity_milli: r.quantity_milli })
  }
})
export const saveBudgetLine = (a: Actor, id: string | null, f: Fields<'budget_line_items'>) => perform(a, 'edit_budget', async (w) => {
  if (!id) return void w.insert('budget_line_items', f)
  const before = await db.budget_line_items.get(id)
  if (!before) throw new AppError('not_found')
  w.update('budget_line_items', before, f)
})
/** Freezes the current budget and continues in a copy, so earlier assumptions stay readable. */
export const newBudgetVersion = (a: Actor, id: string, name: string) => perform(a, 'new_budget_version', async (w) => {
  const before = await db.budget_versions.get(id)
  if (!before) throw new AppError('not_found')
  w.update('budget_versions', before, { active: false })
  const copy = w.insert('budget_versions', { name, start_date: before.start_date, assumptions: before.assumptions, active: true })
  for (const l of (await db.budget_line_items.where('farm_id').equals(a.farmId).toArray()).filter((x) => x.budget_id === id)) {
    const { id: _i, farm_id: _f, created_at: _c, updated_at: _u, created_by: _cb, updated_by: _ub, version: _v, ...fields } = l
    w.insert('budget_line_items', { ...fields, budget_id: copy.id })
  }
  return copy.id
})
export const saveMember = (a: Actor, id: string | null, f: Omit<Fields<'farm_memberships'>, 'user_id'>) => perform(a, 'save_member', async (w) => {
  if (!id) return void w.insert('farm_memberships', { ...f, user_id: null })
  const before = await db.farm_memberships.get(id)
  if (!before) throw new AppError('not_found')
  w.update('farm_memberships', before, f)
})
