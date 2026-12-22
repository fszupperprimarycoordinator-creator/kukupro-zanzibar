import { db, newId, perform, type Actor, type Fields, type Work } from './db'
import { AppError } from '../domain/errors'
import { defaultAssumptions, defaultLines, resizedLines } from '../domain/budget'
import { BIRD_GRAMS, birdsOnMorning } from '../domain/growth'
import { addDays, today } from '../domain/dates'
import { firstNegativeDate, liveBirds, saleableEggs } from '../domain/flock'
import { invoiceTotal, lineTotal, saleBalance, paidAmount } from '../domain/finance'
import { stockOnHand } from '../domain/inventory'
import { BIRD_PRODUCTS, heldByFlock, heldEggs, isEggItem, restrictionOn, type HealthRecords, type Restriction } from '../domain/health'
import { formatQty, toMilli } from '../domain/units'
import { GROUPS, type Batch, type BirdMovement, type EggLog, type Expense, type Group, type Payment, type Sale, type StockMovement, type Treatment } from '../domain/schemas'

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
    entered_quantity: '', entered_unit: '', batch_id: null, log_id: null, sale_id: null, egg_log_id: null, expense_id: null, treatment_id: null,
    lot: '', expiry_date: null, notes: '', reverses_id: null, ...r,
  })
}
async function eggItem(farmId: string) {
  return (await db.inventory_items.where('farm_id').equals(farmId).toArray()).find(isEggItem)
}
async function healthRecords(farmId: string): Promise<HealthRecords> {
  const [treatments, birds, stock] = await Promise.all([db.treatment_records, db.bird_movements, db.inventory_movements].map((t) => t.where('farm_id').equals(farmId).toArray()))
  return { treatments, birds, stock } as unknown as HealthRecords
}
async function activeBatch(id: string): Promise<Batch> {
  const b = await db.flock_batches.get(id)
  if (!b) throw new AppError('not_found')
  if (b.status !== 'active') throw new AppError('batch_not_active')
  return b
}

// ---------------------------------------------------------------- farm set-up

export interface FarmDraft extends Omit<Fields<'farms'>, 'timezone' | 'currency' | 'mortality_alert_pct' | 'withdrawal_policy' | 'is_demo'> {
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
    w.insert('farms', { ...farm, timezone: 'Africa/Dar_es_Salaam', currency: 'TZS', mortality_alert_pct: 0.5, withdrawal_policy: 'block', is_demo: options.demo ?? false }, farmId)
    const year = (farm.planned_start ?? today()).slice(2, 4)
    const assumptions = defaultAssumptions(birds)
    for (const g of GROUPS) {
      if (birds[g] === 0) continue
      const house = w.insert('houses', { name: houseNames[g], production_group: g, floor_area_m2: null, capacity: null, allow_multiple_batches: false, notes: '', active: true })
      w.insert('flock_batches', {
        code: `${g.slice(0, 3).toUpperCase()}-${year}-01`, house_id: house.id, production_group: g, breed: '', supplier: '', source_ref: '',
        hatch_date: null, arrival_date: farm.planned_start, birds_ordered: birds[g], extra_birds: 0, males: null, females: null,
        status: 'planned', planned_output_date: null, notes: '', growth_profile_id: null,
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
  if (f.hatch_date && f.arrival_date && f.hatch_date > f.arrival_date) throw new AppError('hatch_after_arrival')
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
    batch_id: m.batch_id, log_id: m.log_id, sale_id: m.sale_id, egg_log_id: m.egg_log_id, expense_id: m.expense_id, treatment_id: m.treatment_id ?? null, lot: m.lot, expiry_date: m.expiry_date, notes, reverses_id: m.id,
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
  if (m.treatment_id) throw new AppError('void_the_treatment')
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
  /** Reason for selling during a withdrawal period; only used when the farm's rule is "warn". */
  withdrawalReason?: string
}
/** Names the reason a sale is restricted, for the person at the till. */
export function restrictionError(r: Restriction, flock: string): AppError {
  return new AppError(`withdrawal_${r.rule}`, { flock, product: r.treatment.product, until: r.until ?? '' })
}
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

  const eggs = await eggItem(a.farmId)
  const isBird = (l: SaleLineInput) => BIRD_PRODUCTS.has(l.product)
  const eggMilli = (l: SaleLineInput) => (l.product === 'eggs' ? l.quantityMilli * l.eggsPerUnit! : 0)
  for (const l of i.lines) {
    if (isBird(l) && (!l.batchId || l.birds < 1)) throw new AppError('bird_sale_needs_batch')
    if (l.product === 'eggs' && (!l.eggsPerUnit || !eggs)) throw new AppError('eggs_per_unit')
  }

  // Withdrawal periods: refuse, or require a recorded reason if the farm's rule is "warn".
  const health = await healthRecords(a.farmId)
  const reason = i.withdrawalReason?.trim() ?? ''
  const mayOverride = (await db.farms.get(a.farmId))?.withdrawal_policy === 'warn'
  let overridden = false
  const restricted = (error: AppError) => {
    if (!mayOverride) throw error
    if (!reason) throw new AppError('withdrawal_reason')
    overridden = true
  }
  for (const l of i.lines.filter(isBird)) {
    const batch = await activeBatch(l.batchId!)
    const r = restrictionOn(batch.id, 'meat', i.date, health)
    if (r) restricted(restrictionError(r, batch.code))
  }
  const eggsNeeded = i.lines.reduce((s, l) => s + eggMilli(l), 0)
  const held = eggsNeeded > 0 ? heldByFlock(health) : []
  let safe = 0
  if (eggsNeeded > 0) {
    const available = stockOnHand(health.stock.filter((m) => m.item_id === eggs!.id))
    if (eggsNeeded > available) throw new AppError('not_enough_eggs', { available: formatQty(Math.max(0, available)) })
    const heldTotal = held.reduce((s, h) => s + h.milli, 0)
    safe = Math.max(0, available - heldTotal)
    if (eggsNeeded > safe) restricted(new AppError('withdrawal_eggs', { available: formatQty(safe), held: formatQty(heldTotal) }))
  }

  w.insert('sales', { receipt_no: receiptNumber(i.id, i.date), buyer_id: i.buyerId, sale_date: i.date, due_date: i.dueDate, charges_tzs: i.charges, total_tzs: total, delivery: i.delivery, notes: i.notes, status: 'final', void_reason: '', withdrawal_note: overridden ? reason : '' }, i.id)
  const birds: NewBird[] = []
  for (const [n, l] of i.lines.entries()) {
    w.insert('sale_items', {
      sale_id: i.id, product: l.product, description: l.description, batch_id: l.batchId, item_id: l.product === 'eggs' ? eggs!.id : null,
      quantity_milli: l.quantityMilli, unit: l.unit, eggs_per_unit: l.product === 'eggs' ? l.eggsPerUnit : null, birds: isBird(l) ? l.birds : 0,
      unit_price_tzs: l.unitPrice, discount_tzs: l.discount, line_total_tzs: totals[n]!,
    })
    if (isBird(l)) birds.push({ batch_id: l.batchId!, kind: 'sale', quantity: l.birds, event_date: i.date, sale_id: i.id })
    let left = eggMilli(l)
    const takeEggs = (most: number, batchId: string | null) => {
      const quantity = Math.min(left, most)
      if (quantity <= 0) return 0
      addStock(w, { item_id: eggs!.id, kind: 'sale', quantity_milli: quantity, event_date: i.date, entered_quantity: formatQty(l.quantityMilli), entered_unit: l.unit, sale_id: i.id, batch_id: batchId })
      left -= quantity
      return quantity
    }
    safe -= takeEggs(safe, null)
    // Held eggs sold knowingly carry their flock, so they stop counting as held.
    for (const h of held) h.milli -= takeEggs(h.milli, h.batchId)
  }
  await addBirds(w, birds)
  if (i.paid > 0) addPaymentRow(w, { direction: 'in', sale_id: i.id, amount_tzs: i.paid, payment_date: i.date, method: i.method, reference: i.reference })
  if (overridden) w.audit('sale_in_withdrawal', 'sales', i.id, reason, null, null)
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

// ---------------------------------------------------------------- weighing and growth

export interface WeighingInput {
  id: string; batchId: string; date: string; scale: string; observer: string; notes: string
  /** Either every bird's weight, or a number of birds and their weight together. */
  weightsG: number[] | null; birds: number; totalG: number
}
export const recordWeighing = (a: Actor, i: WeighingInput) => perform(a, 'weighing', async (w) => {
  if (await db.weight_samples.get(i.id)) return
  await notFuture(a, i.date)
  await activeBatch(i.batchId)
  const birds = i.weightsG ? i.weightsG.length : i.birds
  const totalG = i.weightsG ? i.weightsG.reduce((s, x) => s + x, 0) : i.totalG
  if (birds < 1) throw new AppError('no_weights')
  const average = totalG / birds
  if (average < BIRD_GRAMS.min || average > BIRD_GRAMS.max) throw new AppError('weight_unlikely')
  const moves = await db.bird_movements.where('batch_id').equals(i.batchId).toArray()
  const present = Math.max(birdsOnMorning(moves, i.date), liveBirds(moves, i.date))
  if (birds > present) throw new AppError('sample_too_big', { present })
  w.insert('weight_samples', { batch_id: i.batchId, sample_date: i.date, method: i.weightsG ? 'individual' : 'group', birds, total_g: totalG, weights_g: i.weightsG ?? [], scale: i.scale, observer: i.observer, notes: i.notes, reverses_id: null }, i.id)
})
export const reverseWeighing = (a: Actor, id: string, reasonText: string) => perform(a, 'correct_weighing', async (w) => {
  const reason = needReason(reasonText)
  const s = await db.weight_samples.get(id)
  if (!s || s.reverses_id) throw new AppError('not_found')
  if ((await db.weight_samples.where('batch_id').equals(s.batch_id).toArray()).some((x) => x.reverses_id === id)) throw new AppError('already_corrected')
  w.insert('weight_samples', { batch_id: s.batch_id, sample_date: s.sample_date, method: s.method, birds: s.birds, total_g: s.total_g, weights_g: s.weights_g, scale: s.scale, observer: s.observer, notes: reason, reverses_id: s.id })
  w.audit('correct_weighing', 'weight_samples', id, reason, s, null)
})
export const saveProfile = (a: Actor, id: string | null, f: Fields<'breed_profiles'>) => perform(a, 'growth_target', async (w) => {
  const fields = { ...f, points: [...f.points].sort((x, y) => x.age_days - y.age_days) }
  if (!id) return w.insert('breed_profiles', fields).id
  const before = await db.breed_profiles.get(id)
  if (!before) throw new AppError('not_found')
  w.update('breed_profiles', before, fields)
  return id
})
export const chooseProfile = (a: Actor, batchId: string, profileId: string | null) => perform(a, 'choose_target', async (w) => {
  const b = await db.flock_batches.get(batchId)
  if (!b || (profileId && !(await db.breed_profiles.get(profileId)))) throw new AppError('not_found')
  w.update('flock_batches', b, { growth_profile_id: profileId })
})

// ---------------------------------------------------------------- health

export const recordHealthEvent = (a: Actor, f: Omit<Fields<'health_events'>, 'status' | 'void_reason'>) => perform(a, 'health_event', async (w) => {
  await notFuture(a, f.event_date)
  await activeBatch(f.batch_id)
  if (f.kind === 'signs' && f.symptoms.length === 0 && !f.notes.trim()) throw new AppError('health_empty')
  return w.insert('health_events', { ...f, status: 'active', void_reason: '' }).id
})
export const voidHealthEvent = (a: Actor, id: string, reasonText: string) => perform(a, 'void_health', async (w) => {
  const reason = needReason(reasonText)
  const e = await db.health_events.get(id)
  if (!e) throw new AppError('not_found')
  if (e.status === 'void') throw new AppError('already_corrected')
  w.update('health_events', e, { status: 'void', void_reason: reason })
  w.audit('void_health', 'health_events', id, reason, null, null)
})

export type Withdrawal = Pick<Treatment, 'meat_rule' | 'meat_days' | 'egg_rule' | 'egg_days' | 'source' | 'source_ref'>
export interface TreatmentInput extends Withdrawal {
  batchId: string; category: Treatment['category']; product: string; purpose: string; startDate: string; lastDate: string
  dose: string; givenBy: string; lot: string; expiryDate: string | null; reaction: string
  /** Stock used, if the product is kept in stock. */
  used: { itemId: string; quantityMilli: number; entered: string } | null
  /** The calendar entry this completes, and when to repeat it. */
  planId: string | null; nextDue: string | null
}
const MAX_COURSE_DAYS = 90
export const recordTreatment = (a: Actor, i: TreatmentInput) => perform(a, 'treatment', async (w) => {
  await notFuture(a, i.startDate)
  await activeBatch(i.batchId)
  if (i.lastDate > addDays(i.startDate, MAX_COURSE_DAYS)) throw new AppError('course_too_long', { days: MAX_COURSE_DAYS })
  const t = w.insert('treatment_records', {
    batch_id: i.batchId, category: i.category, product: i.product, purpose: i.purpose, start_date: i.startDate, last_date: i.lastDate, dose: i.dose, given_by: i.givenBy,
    lot: i.lot, expiry_date: i.expiryDate, reaction: i.reaction, item_id: i.used?.itemId ?? null,
    meat_rule: i.meat_rule, meat_days: i.meat_days, egg_rule: i.egg_rule, egg_days: i.egg_days, source: i.source, source_ref: i.source_ref, status: 'active', void_reason: '',
  })
  if (i.used) {
    const item = await db.inventory_items.get(i.used.itemId)
    if (!item) throw new AppError('not_found')
    addStock(w, { item_id: item.id, kind: 'issue', quantity_milli: i.used.quantityMilli, event_date: i.startDate, entered_quantity: i.used.entered, entered_unit: item.base_unit, batch_id: i.batchId, treatment_id: t.id, lot: i.lot, expiry_date: i.expiryDate })
  }
  if (i.planId) await completePlan(w, i.planId, i.startDate, t.id, i.nextDue)
  return t.id
})
/** Fills in a period that was unknown. A period already entered can only be changed by cancelling the record, with a reason. */
export const setWithdrawal = (a: Actor, id: string, f: Withdrawal) => perform(a, 'set_withdrawal', async (w) => {
  const t = await db.treatment_records.get(id)
  if (!t || t.status === 'void') throw new AppError('not_found')
  const changes: Partial<Withdrawal> = { source: f.source, source_ref: f.source_ref }
  if (t.meat_rule === 'unknown') Object.assign(changes, { meat_rule: f.meat_rule, meat_days: f.meat_days })
  if (t.egg_rule === 'unknown') Object.assign(changes, { egg_rule: f.egg_rule, egg_days: f.egg_days })
  if (t.meat_rule !== 'unknown' && t.egg_rule !== 'unknown') throw new AppError('already_corrected')
  // The earlier source still explains the earlier period, so keep both.
  if (t.source !== 'unknown') Object.assign(changes, { source_ref: `${t.source_ref}; ${f.source_ref}`.slice(0, 200) })
  const pick = (x: Withdrawal) => ({ meat: x.meat_days ?? x.meat_rule, egg: x.egg_days ?? x.egg_rule, source: x.source, ref: x.source_ref })
  const after = w.update('treatment_records', t, changes)
  w.audit('set_withdrawal', 'treatment_records', id, f.source_ref, pick(t), pick(after))
})
/** Cancels a wrongly entered treatment. This lifts its sales restriction, so a reason is kept. */
export const voidTreatment = (a: Actor, id: string, reasonText: string) => perform(a, 'void_treatment', async (w) => {
  const reason = needReason(reasonText)
  const t = await db.treatment_records.get(id)
  if (!t) throw new AppError('not_found')
  if (t.status === 'void') throw new AppError('already_corrected')
  const after = w.update('treatment_records', t, { status: 'void', void_reason: reason })
  const moves = await db.inventory_movements.where('farm_id').equals(a.farmId).toArray()
  for (const m of moves.filter((x) => x.treatment_id === id && !x.reverses_id)) reverseStockRow(w, m, reason)
  const plan = (await db.vaccination_events.where('batch_id').equals(t.batch_id).toArray()).find((p) => p.treatment_id === id)
  if (plan) w.update('vaccination_events', plan, { status: 'planned', done_date: null, treatment_id: null })
  w.audit('void_treatment', 'treatment_records', id, reason, t, after)
})

export const savePlan = (a: Actor, id: string | null, f: Omit<Fields<'vaccination_events'>, 'status' | 'done_date' | 'treatment_id'>) => perform(a, 'health_plan', async (w) => {
  if (!id) return void w.insert('vaccination_events', { ...f, status: 'planned', done_date: null, treatment_id: null })
  const before = await db.vaccination_events.get(id)
  if (!before || before.status !== 'planned') throw new AppError('not_found')
  w.update('vaccination_events', before, f)
})
async function completePlan(w: Work, id: string, date: string, treatmentId: string | null, nextDue: string | null): Promise<void> {
  const p = await db.vaccination_events.get(id)
  if (!p || p.status !== 'planned') throw new AppError('already_corrected')
  w.update('vaccination_events', p, { status: 'done', done_date: date, treatment_id: treatmentId })
  if (nextDue) {
    if (nextDue <= date) throw new AppError('next_due_past')
    w.insert('vaccination_events', { batch_id: p.batch_id, kind: p.kind, title: p.title, due_date: nextDue, protocol_ref: p.protocol_ref, responsible: p.responsible, notes: p.notes, status: 'planned', done_date: null, treatment_id: null })
  }
}
/** Completes a check. Vaccines and medicines are completed by recording what was given. */
export const finishCheck = (a: Actor, id: string, date: string, nextDue: string | null) => perform(a, 'health_plan', async (w) => {
  await notFuture(a, date)
  if ((await db.vaccination_events.get(id))?.kind !== 'check') throw new AppError('record_treatment')
  await completePlan(w, id, date, null, nextDue)
})
export const cancelPlan = (a: Actor, id: string, reasonText: string) => perform(a, 'cancel_plan', async (w) => {
  const reason = needReason(reasonText)
  const p = await db.vaccination_events.get(id)
  if (!p || p.status !== 'planned') throw new AppError('not_found')
  w.update('vaccination_events', p, { status: 'cancelled' })
  w.audit('cancel_plan', 'vaccination_events', id, reason, null, null)
})

/** Removes held eggs from stock as discarded. */
export const discardHeldEggs = (a: Actor, i: { batchId: string; quantity: number; date: string; notes: string }) => perform(a, 'discard_eggs', async (w) => {
  await notFuture(a, i.date)
  const eggs = await eggItem(a.farmId)
  if (!eggs) throw new AppError('not_found')
  const held = heldEggs(i.batchId, await healthRecords(a.farmId))
  if (i.quantity < 1 || toMilli(i.quantity) > held) throw new AppError('not_that_many_held', { held: formatQty(held) })
  addStock(w, { item_id: eggs.id, kind: 'wastage', quantity_milli: toMilli(i.quantity), event_date: i.date, entered_quantity: String(i.quantity), entered_unit: 'egg', batch_id: i.batchId, notes: i.notes })
})
/**
 * Held eggs already left stock without being recorded as such, for example sold
 * on a phone that had not heard of the treatment. Attributes them to the flock
 * with a reason; the stock total does not change.
 */
export const explainMissingEggs = (a: Actor, i: { batchId: string; quantity: number; reason: string }) => perform(a, 'explain_eggs', async (w) => {
  const reason = needReason(i.reason)
  const eggs = await eggItem(a.farmId)
  const r = await healthRecords(a.farmId)
  if (!eggs) throw new AppError('not_found')
  const missing = Math.min(heldEggs(i.batchId, r), heldByFlock(r).reduce((s, h) => s + h.milli, 0) - Math.max(0, stockOnHand(r.stock.filter((m) => m.item_id === eggs.id))))
  if (i.quantity < 1 || toMilli(i.quantity) > missing) throw new AppError('not_that_many_held', { held: formatQty(Math.max(0, missing)) })
  const row = { item_id: eggs.id, quantity_milli: toMilli(i.quantity), event_date: await farmToday(a), notes: reason }
  const out = addStock(w, { ...row, kind: 'adjust_out', batch_id: i.batchId })
  addStock(w, { ...row, kind: 'adjust_in' })
  w.audit('explain_eggs', 'inventory_movements', out.id, reason, null, { eggs: i.quantity })
})
