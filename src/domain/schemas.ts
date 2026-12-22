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
  mortality_alert_pct: pct,
  /** What happens when someone sells during a withdrawal period. Files from before 0.2 have no value. */
  withdrawal_policy: z.enum(['block', 'warn']).default('block'),
  is_demo: z.boolean(),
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
  /** Target growth curve chosen for this flock. */
  growth_profile_id: uuid.nullable().default(null),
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
  egg_log_id: uuid.nullable(), expense_id: uuid.nullable(), treatment_id: uuid.nullable().default(null),
  lot: text(80), expiry_date: date.nullable(), notes: text(1000), reverses_id: uuid.nullable(),
  /** The order line this delivery belongs to. */
  order_id: uuid.nullable().default(null), order_line_id: uuid.nullable().default(null),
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
  /** Why a sale went ahead during a withdrawal period (only when the farm allows it). Never printed for the buyer. */
  withdrawal_note: text(500).default(''),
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
  /** Link to the supplier list; `supplier` keeps the name as it was. */
  supplier_id: uuid.nullable().default(null), order_id: uuid.nullable().default(null), due_date: date.nullable().default(null),
  amount_tzs: money, batch_id: uuid.nullable(),
  /** operating → P&L now; stock → P&L when used; capital → never in operating P&L; opening_stock → values stock already owned, no cash. */
  treatment: z.enum(['operating', 'stock', 'capital', 'opening_stock']),
  reverses_id: uuid.nullable(),
})
export const PAYMENT_METHODS = ['cash', 'mobile_money', 'bank', 'other'] as const
export const payment = z.object({
  ...base,
  direction: z.enum(['in', 'out']), sale_id: uuid.nullable(), expense_id: uuid.nullable(),
  /** A deposit paid before delivery (out), or money the supplier returned (in). */
  order_id: uuid.nullable().default(null),
  amount_tzs: positive, payment_date: date, method: z.enum(PAYMENT_METHODS), reference: text(120), reverses_id: uuid.nullable(),
}).refine((p) => [p.sale_id, p.expense_id, p.order_id].filter(Boolean).length === 1 && !(p.sale_id && p.direction === 'out') && !(p.expense_id && p.direction === 'in'), { message: 'payment_target', path: ['direction'] })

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
export const SYMPTOMS = ['sudden_death', 'less_feed', 'less_water', 'weak', 'breathing', 'diarrhoea', 'swelling', 'skin', 'lame', 'nervous', 'egg_drop', 'other'] as const
/** Signs seen by anyone, or a professional's findings. Signs and diagnosis are kept in separate fields. */
export const healthEvent = z.object({
  ...base,
  batch_id: uuid, event_date: date, kind: z.enum(['signs', 'professional']), severity: z.enum(['mild', 'moderate', 'severe']),
  symptoms: z.array(z.enum(SYMPTOMS)).max(SYMPTOMS.length), affected_birds: count.nullable(), isolated: z.boolean(), notes: text(2000),
  professional: text(120), credentials: text(200), diagnosis: text(500), plan: text(2000),
  status: z.enum(['active', 'void']), void_reason: text(500),
}).refine((e) => (e.kind === 'professional' ? e.professional !== '' : e.professional === '' && e.diagnosis === '' && e.plan === ''), { message: 'professional_needed', path: ['professional'] })
export const WITHDRAWAL_RULES = ['days', 'unknown', 'never'] as const
const withdrawalDays = z.number().int().min(0).max(1000).nullable()
/** A medicine or vaccine that was given. */
export const treatment = z.object({
  ...base,
  batch_id: uuid, category: z.enum(['medicine', 'vaccine']), product: name, purpose: text(300),
  start_date: date, last_date: date, dose: text(500), given_by: text(120), lot: text(80), expiry_date: date.nullable(), reaction: text(1000),
  item_id: uuid.nullable(),
  meat_rule: z.enum(WITHDRAWAL_RULES), meat_days: withdrawalDays, egg_rule: z.enum(WITHDRAWAL_RULES), egg_days: withdrawalDays,
  /** Where the withdrawal periods come from, and which label or person. */
  source: z.enum(['label', 'vet', 'unknown']), source_ref: text(200),
  status: z.enum(['active', 'void']), void_reason: text(500),
}).refine((t) => t.last_date >= t.start_date, { message: 'treatment_dates', path: ['last_date'] })
  .refine((t) => (t.meat_rule === 'days') === (t.meat_days !== null) && (t.egg_rule === 'days') === (t.egg_days !== null), { message: 'withdrawal_days', path: ['meat_days'] })
  .refine((t) => (t.meat_rule === 'unknown' && t.egg_rule === 'unknown') || (t.source !== 'unknown' && t.source_ref !== ''), { message: 'withdrawal_needs_source', path: ['source_ref'] })
/** The health calendar. Dates and products come from the farm's own programme; the app suggests none. */
export const healthPlan = z.object({
  ...base,
  batch_id: uuid, kind: z.enum(['vaccine', 'medicine', 'check']), title: name, due_date: date,
  protocol_ref: text(300), responsible: text(120), notes: text(1000),
  status: z.enum(['planned', 'done', 'cancelled']), done_date: date.nullable(), treatment_id: uuid.nullable(),
}).refine((p) => p.kind === 'check' || p.protocol_ref !== '', { message: 'protocol_needed', path: ['protocol_ref'] })
/** Birds weighed on one occasion: as a group, or one by one. */
export const weightSample = z.object({
  ...base,
  batch_id: uuid, sample_date: date, method: z.enum(['group', 'individual']), birds: z.number().int().min(1).max(100_000), total_g: positive,
  weights_g: z.array(z.number().int().min(10, 'weight_unlikely').max(15_000, 'weight_unlikely')).max(500, 'too_many_weights'),
  scale: text(120), observer: text(120), notes: text(1000), reverses_id: uuid.nullable(),
}).refine((s) => s.total_g >= s.birds * 10 && s.total_g <= s.birds * 15_000, { message: 'weight_unlikely', path: ['total_g'] })
  .refine((s) => (s.method === 'group' ? s.weights_g.length === 0 : s.weights_g.length === s.birds && s.weights_g.reduce((a, b) => a + b, 0) === s.total_g), { message: 'weights_mismatch', path: ['weights_g'] })
/** Eggs weighed together, usually a tray. */
export const eggWeight = z.object({
  ...base,
  batch_id: uuid, sample_date: date, eggs: z.number().int().min(1).max(100_000), total_g: positive,
  scale: text(120), notes: text(1000), reverses_id: uuid.nullable(),
}).refine((s) => s.total_g >= s.eggs * 20 && s.total_g <= s.eggs * 120, { message: 'egg_weight_unlikely', path: ['total_g'] })
export const PROFILE_STATUS = ['illustrative', 'user_entered', 'verified'] as const
/** A target weight range by age, with where it came from. */
export const growthProfile = z.object({
  ...base,
  name, production_group: group,
  points: z.array(z.object({ age_days: z.number().int().min(0).max(1000), low_g: z.number().int().min(10, 'weight_unlikely').max(15_000, 'weight_unlikely'), high_g: z.number().int().min(10, 'weight_unlikely').max(15_000, 'weight_unlikely') })).min(1, 'target_points').max(60),
  source: z.string().trim().min(1, 'target_source').max(300), checked_on: date.nullable(), status: z.enum(PROFILE_STATUS), notes: text(1000), active: z.boolean(),
}).refine((p) => p.points.every((x) => x.low_g <= x.high_g), { message: 'target_range', path: ['points'] })
  .refine((p) => new Set(p.points.map((x) => x.age_days)).size === p.points.length, { message: 'target_same_age', path: ['points'] })
  .refine((p) => p.status !== 'verified' || p.checked_on !== null, { message: 'target_verified', path: ['checked_on'] })
export const SUPPLIES = ['chicks', 'feed', 'health', 'equipment', 'transport', 'other'] as const
export const supplier = z.object({
  ...base,
  name, supplies: z.array(z.enum(SUPPLIES)), phone: text(40), area: text(120), terms: text(300),
  source: text(300), checked_on: date.nullable(), notes: text(1000), active: z.boolean(),
})
export const orderLine = z.object({
  id: uuid, item_id: uuid.nullable(), batch_id: uuid.nullable(),
  /** In the unit ordered (bags); unit_milli is how many thousandths of the base unit one of them holds. */
  quantity_milli: positive, unit: text(40), unit_milli: positive,
  /** null = not known yet. */
  unit_price_tzs: money.nullable(),
})
export type OrderLine = z.infer<typeof orderLine>
export const purchaseOrder = z.object({
  ...base,
  order_no: z.string().min(1).max(40), supplier_id: uuid, kind: z.enum(['stock', 'chicks']), order_date: date, expected_date: date.nullable(),
  status: z.enum(['draft', 'ordered', 'closed', 'cancelled']), close_reason: text(500), terms: text(300), notes: text(1000),
  lines: z.array(orderLine).min(1, 'order_lines').max(50),
}).refine((o) => !o.expected_date || o.expected_date >= o.order_date, { message: 'expected_before_order', path: ['expected_date'] })
  .refine((o) => o.lines.every((l) => (o.kind === 'stock' ? l.item_id && !l.batch_id : l.batch_id && !l.item_id)), { message: 'order_lines', path: ['lines'] })
  .refine((o) => new Set(o.lines.map((l) => l.item_id ?? l.batch_id)).size === o.lines.length, { message: 'order_same_item', path: ['lines'] })
export const task = z.object({
  ...base,
  title: name, notes: text(1000), due_date: date.nullable(), repeat_days: z.number().int().min(1).max(365).nullable(),
  /** Where it is done, and the team member it is for. Neither can change later: see guard_task() on the server. */
  house_id: uuid.nullable(), assigned_to: uuid.nullable(),
  urgent: z.boolean(), status: z.enum(['active', 'cancelled']), cancel_reason: text(500),
}).refine((t) => !t.repeat_days || t.due_date, { message: 'repeat_needs_date', path: ['due_date'] })
export const taskEvent = z.object({ ...base, task_id: uuid, event_date: date, note: text(500), reverses_id: uuid.nullable() })
export const DOCUMENT_KINDS = ['photo', 'receipt', 'permit', 'certificate', 'label', 'contract', 'other'] as const
export const LINKS = ['flock_batches', 'health_events', 'treatment_records', 'expenses', 'purchase_orders', 'suppliers', 'sales', 'tasks'] as const
export const MAX_FILE_BYTES = 5 * 1024 * 1024
/** Describes a photo or PDF. The file itself is in the device's `files` store and the server's private bucket. */
export const document = z.object({
  ...base,
  title: name, kind: z.enum(DOCUMENT_KINDS), doc_date: date, expiry_date: date.nullable(), notes: text(1000),
  linked_table: z.enum(LINKS).nullable(), linked_id: uuid.nullable(),
  mime: z.enum(['image/jpeg', 'application/pdf']), size_bytes: z.number().int().min(1).max(MAX_FILE_BYTES),
  status: z.enum(['active', 'void']), void_reason: text(500),
}).refine((d) => (d.linked_table === null) === (d.linked_id === null), { message: 'invalid_link', path: ['linked_id'] })
export const auditEvent = z.object({
  ...base, action: z.string().max(60), table_name: z.string().max(60), record_id: uuid,
  reason: text(500), before: z.unknown(), after: z.unknown(),
})

export const SITE_KINDS = ['house', 'gate', 'feed_store', 'egg_point', 'water_tank', 'utility', 'isolation', 'footbath', 'waste', 'path', 'tree'] as const
export type SiteObjectKind = (typeof SITE_KINDS)[number]
const place = z.number().int().min(-50_000).max(50_000), side = z.number().int().min(30).max(20_000), plot = z.number().int().min(500).max(100_000)
const siteObject = z.object({ id: uuid, kind: z.enum(SITE_KINDS), house_id: uuid.nullable(), name: text(60), x_cm: place, y_cm: place, width_cm: side, depth_cm: side, turn_deg: z.number().int().min(0).max(359) })
export type SiteObject = z.infer<typeof siteObject>
/** Where things stand on the site, in centimetres from the middle of the plot. One per farm. */
export const siteLayout = z.object({ ...base, width_cm: plot, depth_cm: plot, objects: z.array(siteObject).max(80) })
  .refine((l) => l.objects.every((o) => (o.kind === 'house') === (o.house_id !== null)), { message: 'layout_house', path: ['objects'] })
  .refine((l) => { const h = l.objects.flatMap((o) => o.house_id ?? []); return new Set(h).size === h.length && new Set(l.objects.map((o) => o.id)).size === l.objects.length }, { message: 'layout_twice', path: ['objects'] })
export const PRICE_PRODUCTS = ['live_bird', 'dressed_bird', 'eggs', 'spent_hen', 'chick', 'feed', 'manure', 'other'] as const
export const PRICE_UNITS = ['bird', 'kg', 'tray', 'egg', 'bag', 'piece'] as const
export const PRICE_LEVELS = ['farm_gate', 'wholesale', 'retail'] as const
export const PRICE_SOURCES = ['seen', 'told', 'published'] as const
/** A price somebody noted on a day at a place. Never an official price; "checked" means the farm's owner looked into it. */
export const priceObservation = z.object({
  ...base,
  observed_on: date, product: z.enum(PRICE_PRODUCTS), detail: text(120), unit: z.enum(PRICE_UNITS), price_tzs: money.min(1, 'amount_required'),
  level: z.enum(PRICE_LEVELS), market: name, source_kind: z.enum(PRICE_SOURCES), source: text(300), confidence: z.enum(['sure', 'unsure']),
  status: z.enum(['reported', 'checked', 'void']), checked_by: uuid.nullable(), checked_on: date.nullable(), void_reason: text(500), notes: text(1000),
}).refine((p) => p.source_kind === 'seen' || p.source, { message: 'price_source', path: ['source'] })
  .refine((p) => p.product !== 'other' || p.detail, { message: 'price_detail', path: ['detail'] })
/** Weather somebody read or saw on the farm: outdoors, or inside one house. */
export const weatherObservation = z.object({
  ...base,
  observed_on: date, observed_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), house_id: uuid.nullable(),
  temperature_c: z.number().min(0).max(60).nullable(), humidity_pct: z.number().int().min(0).max(100).nullable(), rain: z.enum(['none', 'light', 'heavy']).nullable(),
  notes: text(1000), status: z.enum(['active', 'void']), void_reason: text(500),
}).refine((w) => w.temperature_c !== null || w.humidity_pct !== null || w.rain !== null, { message: 'weather_empty', path: ['temperature_c'] })
export const SCHEMAS = {
  farms: farm, farm_memberships: membership, houses: house, flock_batches: batch,
  daily_flock_logs: dailyLog, bird_movements: birdMovement, egg_production_logs: eggLog,
  inventory_items: inventoryItem, inventory_movements: stockMovement,
  buyers: buyer, sales: sale, sale_items: saleItem, expenses: expense, payments: payment,
  budget_versions: budget, budget_line_items: budgetLine, audit_events: auditEvent,
  treatment_records: treatment, health_events: healthEvent, vaccination_events: healthPlan,
  weight_samples: weightSample, breed_profiles: growthProfile, egg_weight_samples: eggWeight, site_layouts: siteLayout,
  price_observations: priceObservation, weather_observations: weatherObservation,
  suppliers: supplier, purchase_orders: purchaseOrder,
  tasks: task, task_events: taskEvent, documents: document,
} as const
export type TableName = keyof typeof SCHEMAS
export type Row<T extends TableName> = z.infer<(typeof SCHEMAS)[T]>
export const TABLES = Object.keys(SCHEMAS) as TableName[]

/** Tables whose rows may be edited in place (with a version check). All others are append-only. */
export const EDITABLE: ReadonlySet<TableName> = new Set<TableName>([
  'farms', 'farm_memberships', 'houses', 'flock_batches', 'inventory_items', 'buyers', 'sales', 'budget_versions', 'budget_line_items',
  'treatment_records', 'health_events', 'vaccination_events', 'breed_profiles', 'suppliers', 'purchase_orders', 'tasks', 'documents', 'site_layouts', 'price_observations', 'weather_observations',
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
export type Treatment = Row<'treatment_records'>
export type HealthEvent = Row<'health_events'>
export type HealthPlan = Row<'vaccination_events'>
export type PriceObservation = Row<'price_observations'>
export type WeatherObservation = Row<'weather_observations'>
export type SiteLayout = Row<'site_layouts'>
export type EggWeight = Row<'egg_weight_samples'>
export type WeightSample = Row<'weight_samples'>
export type GrowthProfile = Row<'breed_profiles'>
export type Task = Row<'tasks'>
export type TaskEvent = Row<'task_events'>
export type FarmDocument = Row<'documents'>
export type LinkTable = (typeof LINKS)[number]
export type Supplier = Row<'suppliers'>
export type PurchaseOrder = Row<'purchase_orders'>
export type AuditEvent = Row<'audit_events'>
