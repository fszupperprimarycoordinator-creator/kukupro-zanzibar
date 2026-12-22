import { z } from 'zod'
import { isIsoDate } from './dates'

/**
 * Every synced record shape. The same limits are enforced again by CHECK
 * constraints in supabase/migrations; keep the two in step.
 */
const uuid = z.uuid()
const date = z.string().refine(isIsoDate, 'invalid_date')
const count = z.number().int().min(0).max(10_000_000)
const positive = z.number().int().min(1).max(10_000_000_000)
const money = z.number().int().min(0).max(1_000_000_000_000)
const text = (max: number) => z.string().trim().max(max)
const name = z.string().trim().min(1).max(120)
const pct = z.number().min(0).max(100)

export const GROUPS = ['chotara', 'kienyeji', 'broiler', 'layers'] as const
export type Group = (typeof GROUPS)[number]
export const group = z.enum(GROUPS)
export const ROLES = ['owner', 'manager', 'worker', 'vet', 'buyer', 'sysadmin'] as const
export type Role = (typeof ROLES)[number]

const base = {
  id: uuid,
  farm_id: uuid,
  created_at: z.string(),
  updated_at: z.string(),
  created_by: uuid,
  updated_by: uuid,
  /** Last server version seen; 0 until the server has accepted the record. */
  version: z.number().int().min(0),
}

export const farm = z.object({
  ...base,
  name, island: z.enum(['unguja', 'pemba', 'other']), district: text(120),
  timezone: z.string().min(1).max(60), currency: z.literal('TZS'),
  tenure: z.enum(['owned', 'lease', 'other', 'undecided']),
  area_m2: count.nullable(),
  construction_standard: z.enum(['basic', 'standard', 'improved']),
  production_system: z.enum(['intensive', 'semi_intensive', 'free_range']),
  water_available: z.boolean(), electricity_available: z.boolean(),
  planned_start: date.nullable(),
  mortality_alert_pct: pct, is_demo: z.boolean(),
})
export const membership = z.object({
  ...base,
  user_id: uuid.nullable(), phone: z.string().regex(/^\+[1-9]\d{7,14}$/, 'invalid_phone').nullable(),
  display_name: name, role: z.enum(ROLES), house_ids: z.array(uuid), active: z.boolean(),
})
export const house = z.object({
  ...base,
  name, production_group: group, floor_area_m2: count.nullable(), capacity: count.nullable(),
  allow_multiple_batches: z.boolean(), notes: text(1000), active: z.boolean(),
})
export const batch = z.object({
  ...base,
  code: z.string().trim().min(1).max(40), house_id: uuid, production_group: group,
  breed: text(120), supplier: text(120), source_ref: text(120),
  hatch_date: date.nullable(), arrival_date: date.nullable(),
  birds_ordered: count, extra_birds: count, males: count.nullable(), females: count.nullable(),
  status: z.enum(['planned', 'active', 'closed', 'archived']),
  planned_output_date: date.nullable(), notes: text(2000),
})
export const dailyLog = z.object({
  ...base,
  batch_id: uuid, log_date: date, water_status: z.enum(['ok', 'low', 'problem', 'not_checked']),
  water_litres: count.nullable(), observations: text(2000), health_note: text(2000),
})
export const MOVEMENT_KINDS = ['placement', 'addition', 'transfer_in', 'transfer_out', 'death', 'cull', 'sale', 'adjust_in', 'adjust_out'] as const
export const birdMovement = z.object({
  ...base,
  batch_id: uuid, kind: z.enum(MOVEMENT_KINDS), quantity: positive, event_date: date,
  log_id: uuid.nullable(), sale_id: uuid.nullable(), related_batch_id: uuid.nullable(),
  suspected_cause: text(200), notes: text(1000),
  /** Set on a reversal: same kind and quantity as the original, opposite effect. */
  reverses_id: uuid.nullable(),
})
export const eggLog = z.object({
  ...base,
  batch_id: uuid, log_id: uuid.nullable(), log_date: date,
  total: count, cracked: count, dirty: count, rejected: count, reverses_id: uuid.nullable(),
}).refine((e) => e.cracked + e.dirty + e.rejected <= e.total, { message: 'egg_breakdown', path: ['total'] })
export const ITEM_CATEGORIES = ['feed', 'medicine', 'vaccine', 'packaging', 'fuel', 'general', 'produce'] as const
export const UNITS = ['kg', 'litre', 'piece', 'dose', 'egg'] as const
export const inventoryItem = z.object({
  ...base,
  name, category: z.enum(ITEM_CATEGORIES), base_unit: z.enum(UNITS),
  pack_name: text(40), pack_size_milli: positive.nullable(), reorder_level_milli: count, active: z.boolean(),
})
export const STOCK_KINDS = ['opening', 'purchase', 'produce', 'return', 'adjust_in', 'issue', 'wastage', 'sale', 'expiry', 'adjust_out'] as const
export const stockMovement = z.object({
  ...base,
  item_id: uuid, kind: z.enum(STOCK_KINDS), quantity_milli: positive, event_date: date,
  entered_quantity: text(40), entered_unit: text(40),
  batch_id: uuid.nullable(), log_id: uuid.nullable(), sale_id: uuid.nullable(),
  egg_log_id: uuid.nullable(), expense_id: uuid.nullable(),
  lot: text(80), expiry_date: date.nullable(), notes: text(1000), reverses_id: uuid.nullable(),
})
export const buyer = z.object({
  ...base,
  name, kind: z.enum(['hotel', 'restaurant', 'shop', 'wholesaler', 'supermarket', 'individual', 'other']),
  phone: text(40), area: text(120), notes: text(1000), active: z.boolean(),
})
export const sale = z.object({
  ...base,
  receipt_no: z.string().min(1).max(40), buyer_id: uuid.nullable(), sale_date: date, due_date: date.nullable(),
  charges_tzs: money, total_tzs: money, delivery: text(500), notes: text(1000),
  status: z.enum(['final', 'void']), void_reason: text(500),
})
export const PRODUCTS = ['live_bird', 'dressed_bird', 'spent_hen', 'eggs', 'manure', 'other'] as const
export const saleItem = z.object({
  ...base,
  sale_id: uuid, product: z.enum(PRODUCTS), description: text(200),
  batch_id: uuid.nullable(), item_id: uuid.nullable(),
  quantity_milli: positive, unit: text(40), eggs_per_unit: positive.nullable(),
  birds: count, unit_price_tzs: money, discount_tzs: money, line_total_tzs: money,
})
export const EXPENSE_CATEGORIES = ['chicks', 'feed', 'health', 'labour', 'utilities', 'transport', 'packaging', 'land', 'repairs', 'equipment', 'construction', 'other'] as const
export const expense = z.object({
  ...base,
  expense_date: date, category: z.enum(EXPENSE_CATEGORIES), description: text(300), supplier: text(120),
  amount_tzs: money, batch_id: uuid.nullable(),
  /** operating → P&L now; stock → P&L when used; capital → never in operating P&L; opening_stock → values stock already owned, no cash. */
  treatment: z.enum(['operating', 'stock', 'capital', 'opening_stock']),
  reverses_id: uuid.nullable(),
})
export const PAYMENT_METHODS = ['cash', 'mobile_money', 'bank', 'other'] as const
export const payment = z.object({
  ...base,
  direction: z.enum(['in', 'out']), sale_id: uuid.nullable(), expense_id: uuid.nullable(),
  amount_tzs: positive, payment_date: date, method: z.enum(PAYMENT_METHODS), reference: text(120), reverses_id: uuid.nullable(),
}).refine((p) => (p.direction === 'in' ? p.sale_id && !p.expense_id : p.expense_id && !p.sale_id), { message: 'payment_target', path: ['direction'] })

export const CONFIDENCE = ['missing', 'illustrative', 'user_entered', 'verified_quote'] as const
export const COST_TYPES = ['capital', 'pre_operating', 'livestock', 'monthly'] as const
export const SECTIONS = ['land', 'housing', 'equipment', 'health', 'operations', 'compliance'] as const
export const budgetLine = z.object({
  ...base,
  budget_id: uuid, section: z.enum(SECTIONS), label_key: z.string().max(60).nullable(), label: text(200),
  production_group: group.nullable(), cost_type: z.enum(COST_TYPES),
  quantity_milli: z.number().int().min(0).max(10_000_000_000), unit: text(40), unit_price_tzs: money,
  confidence: z.enum(CONFIDENCE), source: text(300), quote_date: date.nullable(), notes: text(1000),
  sort: z.number().int(), active: z.boolean(),
}).refine((l) => l.confidence !== 'verified_quote' || (l.source !== '' && l.quote_date !== null), { message: 'quote_needs_source', path: ['source'] })

const feedPhase = z.object({
  name: name, from_day: count, to_day: count, g_per_bird_day: z.number().min(0).max(1000),
  price_per_kg_tzs: money,
}).refine((p) => p.to_day >= p.from_day, { message: 'phase_range', path: ['to_day'] })
export const groupPlan = z.object({
  birds: count, extra_pct: pct, chick_price_tzs: money, space_m2_per_bird: z.number().min(0).max(100),
  mortality_pct: pct, mortality_days: z.number().int().min(1).max(1000),
  feed_wastage_pct: pct, feed_phases: z.array(feedPhase),
  /** Share of surviving birds sold for meat at sale_age_days. */
  meat_share_pct: pct, sale_age_days: z.number().int().min(1).max(1000), bird_price_tzs: money,
  /** Of the birds kept, the share that are laying hens. */
  hen_share_pct: pct, lay_start_day: z.number().int().min(1).max(1000), lay_rate_pct: pct, egg_price_tzs: money,
  repeat_cycles: z.boolean(), downtime_days: count,
  confidence: z.enum(CONFIDENCE), source: text(300),
})
export type GroupPlan = z.infer<typeof groupPlan>
export const budgetAssumptions = z.object({
  groups: z.record(group, groupPlan),
  bag_kg: z.number().min(1).max(200), contingency_pct: pct, reserve_months: z.number().int().min(0).max(24),
})
export type BudgetAssumptions = z.infer<typeof budgetAssumptions>
export const budget = z.object({
  ...base, name, start_date: date, assumptions: budgetAssumptions, active: z.boolean(),
})
export const auditEvent = z.object({
  ...base, action: z.string().max(60), table_name: z.string().max(60), record_id: uuid,
  reason: text(500), before: z.unknown(), after: z.unknown(),
})

export const SCHEMAS = {
  farms: farm, farm_memberships: membership, houses: house, flock_batches: batch,
  daily_flock_logs: dailyLog, bird_movements: birdMovement, egg_production_logs: eggLog,
  inventory_items: inventoryItem, inventory_movements: stockMovement,
  buyers: buyer, sales: sale, sale_items: saleItem, expenses: expense, payments: payment,
  budget_versions: budget, budget_line_items: budgetLine, audit_events: auditEvent,
} as const
export type TableName = keyof typeof SCHEMAS
export type Row<T extends TableName> = z.infer<(typeof SCHEMAS)[T]>
export const TABLES = Object.keys(SCHEMAS) as TableName[]

/** Tables whose rows may be edited in place (with a version check). All others are append-only. */
export const EDITABLE: ReadonlySet<TableName> = new Set<TableName>([
  'farms', 'farm_memberships', 'houses', 'flock_batches', 'inventory_items', 'buyers', 'sales', 'budget_versions', 'budget_line_items',
])

export type Farm = Row<'farms'>
export type Membership = Row<'farm_memberships'>
export type House = Row<'houses'>
export type Batch = Row<'flock_batches'>
export type DailyLog = Row<'daily_flock_logs'>
export type BirdMovement = Row<'bird_movements'>
export type EggLog = Row<'egg_production_logs'>
export type InventoryItem = Row<'inventory_items'>
export type StockMovement = Row<'inventory_movements'>
export type Buyer = Row<'buyers'>
export type Sale = Row<'sales'>
export type SaleItem = Row<'sale_items'>
export type Expense = Row<'expenses'>
export type Payment = Row<'payments'>
export type Budget = Row<'budget_versions'>
export type BudgetLine = Row<'budget_line_items'>
export type AuditEvent = Row<'audit_events'>
