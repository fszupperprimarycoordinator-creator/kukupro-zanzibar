import { addDays } from './dates'
import { priceOf, toMilli } from './units'
import { GROUPS, type BudgetAssumptions, type BudgetLine, type Group, type GroupPlan } from './schemas'

export const HORIZON_DAYS = 365
export const MONTHS = 12
const monthOf = (day: number) => Math.min(MONTHS - 1, Math.floor((day * MONTHS) / HORIZON_DAYS))
const zeros = () => Array<number>(MONTHS).fill(0)

// ---------------------------------------------------------------- what-if

/** Percent changes against the saved assumptions; 0 everywhere = the base case. */
export interface WhatIf {
  birds: number; feedPrice: number; chickPrice: number; mortality: number; sellingPrice: number
  construction: number; labour: number; timeToSale: number; performance: number
}
export const NO_CHANGE: WhatIf = { birds: 0, feedPrice: 0, chickPrice: 0, mortality: 0, sellingPrice: 0, construction: 0, labour: 0, timeToSale: 0, performance: 0 }
export const WHAT_IF_KEYS = Object.keys(NO_CHANGE) as (keyof WhatIf)[]
/** Illustrative stress levels, not forecasts. Shown next to the results. */
export const SCENARIOS: Record<'low' | 'base' | 'high', WhatIf> = {
  low: { ...NO_CHANGE, feedPrice: 15, mortality: 50, sellingPrice: -10, construction: 10, performance: -10 },
  base: NO_CHANGE,
  high: { ...NO_CHANGE, feedPrice: -5, mortality: -25, sellingPrice: 5, performance: 5 },
}
const scale = (value: number, pct: number) => value * (1 + pct / 100)
const clampPct = (v: number) => Math.min(100, Math.max(0, v))

export function applyWhatIf(a: BudgetAssumptions, w: WhatIf): BudgetAssumptions {
  const groups = {} as Record<Group, GroupPlan>
  for (const g of GROUPS) {
    const p = a.groups[g]
    groups[g] = {
      ...p,
      birds: Math.max(0, Math.round(scale(p.birds, w.birds))),
      chick_price_tzs: Math.round(scale(p.chick_price_tzs, w.chickPrice)),
      mortality_pct: clampPct(scale(p.mortality_pct, w.mortality)),
      bird_price_tzs: Math.round(scale(p.bird_price_tzs, w.sellingPrice)),
      egg_price_tzs: Math.round(scale(p.egg_price_tzs, w.sellingPrice)),
      sale_age_days: Math.max(1, Math.round(scale(p.sale_age_days, w.timeToSale))),
      lay_start_day: Math.max(1, Math.round(scale(p.lay_start_day, w.timeToSale))),
      lay_rate_pct: clampPct(scale(p.lay_rate_pct, w.performance)),
      feed_phases: p.feed_phases.map((f) => ({ ...f, price_per_kg_tzs: Math.round(scale(f.price_per_kg_tzs, w.feedPrice)) })),
    }
  }
  return { ...a, groups }
}

// ---------------------------------------------------------------- per group

/** Order = planned birds + the editable procurement allowance, rounded up. The allowance is not protection against mortality. */
export function chickOrder(p: Pick<GroupPlan, 'birds' | 'extra_pct'>): number {
  return p.birds + Math.ceil((p.birds * p.extra_pct) / 100 - 1e-9)
}
export function floorArea(p: Pick<GroupPlan, 'birds' | 'space_m2_per_bird'>): number {
  return Math.ceil(p.birds * p.space_m2_per_bird - 1e-9)
}
/** Expected survivors on a day of the cycle: losses spread evenly until mortality_days. */
export function expectedAlive(placed: number, p: Pick<GroupPlan, 'mortality_pct' | 'mortality_days'>, day: number): number {
  return placed * (1 - (p.mortality_pct / 100) * Math.min(1, day / p.mortality_days))
}

export interface PhaseFeed { name: string; kg: number; bags: number; cost: number }
export interface GroupForecast {
  order: number; area: number; firstChickCost: number
  phases: PhaseFeed[]; feedKg: number; feedCost: number
  feedByMonth: number[]; laterChicksByMonth: number[]; revenueByMonth: number[]
  firstRevenueDay: number | null; hasFeedGap: boolean
}

export function forecastGroup(p: GroupPlan, bagKg: number): GroupForecast {
  const order = chickOrder(p)
  const phaseKg = p.feed_phases.map(() => 0)
  const feed = zeros(), chicks = zeros(), revenue = zeros()
  let firstRevenueDay: number | null = null
  let hasFeedGap = false
  const earn = (day: number, amount: number) => {
    if (amount <= 0) return
    revenue[monthOf(day)]! += amount
    firstRevenueDay = firstRevenueDay === null ? day : Math.min(firstRevenueDay, day)
  }

  // Only an all-in/all-out flock leaves the house empty for the next cycle.
  const cycleLength = p.sale_age_days + p.downtime_days
  const repeats = p.repeat_cycles && p.meat_share_pct === 100
  for (let start = 0; order > 0 && start < HORIZON_DAYS; start += cycleLength) {
    if (start > 0) chicks[monthOf(start)]! += order * p.chick_price_tzs
    for (let age = 0; start + age < HORIZON_DAYS; age++) {
      const day = start + age
      const alive = expectedAlive(order, p, age)
      const sold = age >= p.sale_age_days ? p.meat_share_pct / 100 : 0
      if (age === p.sale_age_days) earn(day, alive * (p.meat_share_pct / 100) * p.bird_price_tzs)
      const kept = alive * (1 - sold)
      if (kept <= 0) break
      const index = p.feed_phases.findIndex((f) => age >= f.from_day && age <= f.to_day)
      const phase = p.feed_phases[index]
      if (phase) {
        const kg = (kept * phase.g_per_bird_day * (1 + p.feed_wastage_pct / 100)) / 1000
        phaseKg[index]! += kg
        feed[monthOf(day)]! += kg * phase.price_per_kg_tzs
      } else hasFeedGap = true
      if (age >= p.lay_start_day) earn(day, kept * (p.hen_share_pct / 100) * (p.lay_rate_pct / 100) * p.egg_price_tzs)
    }
    if (!repeats) break
  }

  const phases = p.feed_phases.map((f, i) => ({
    name: f.name, kg: phaseKg[i]!, bags: Math.ceil(phaseKg[i]! / bagKg - 1e-9), cost: Math.round(phaseKg[i]! * f.price_per_kg_tzs),
  }))
  return {
    order, area: floorArea(p), firstChickCost: order * p.chick_price_tzs, phases,
    feedKg: phaseKg.reduce((a, b) => a + b, 0), feedCost: phases.reduce((a, f) => a + f.cost, 0),
    feedByMonth: feed.map(Math.round), laterChicksByMonth: chicks.map(Math.round), revenueByMonth: revenue.map(Math.round),
    firstRevenueDay, hasFeedGap,
  }
}

// ---------------------------------------------------------------- whole budget

export interface BudgetResult {
  groups: Record<Group, GroupForecast>
  capital: number; contingency: number; preOperating: number; livestock: number
  /** Average monthly running cost over 12 months: monthly lines + feed + replacement chicks. */
  monthlyOperating: number
  /** Deepest cumulative shortfall of running costs against revenue. */
  workingCapital: number
  reserve: number; totalFunding: number
  firstRevenueDate: string | null
  months: { costs: number; feed: number; chicks: number; revenue: number; net: number; cumulative: number }[]
  /** 1-based month in which cumulative cash first covers all start-up spending; null = not within 12 months. */
  breakEvenMonth: number | null
  yearOperatingResult: number
  /** What still has no price. Totals are understated while this is non-zero. */
  missingPrices: number
}

export type LineLike = Pick<BudgetLine, 'section' | 'label_key' | 'production_group' | 'cost_type' | 'quantity_milli' | 'unit_price_tzs' | 'active' | 'confidence'>

export function computeBudget(saved: BudgetAssumptions, lines: readonly LineLike[], startDate: string, whatIf: WhatIf = NO_CHANGE): BudgetResult {
  const a = applyWhatIf(saved, whatIf)
  const groups = {} as Record<Group, GroupForecast>
  for (const g of GROUPS) groups[g] = forecastGroup(a.groups[g], a.bag_kg)
  const list = GROUPS.map((g) => groups[g])

  let capital = 0, preOperating = 0, livestock = 0, monthlyLines = 0, missingPrices = 0
  for (const l of lines) {
    if (!l.active) continue
    if (l.confidence === 'missing') { if (l.quantity_milli > 0) missingPrices++; continue }
    let cost = priceOf(l.quantity_milli, l.unit_price_tzs)
    // Houses and equipment are sized per flock, so they grow with the number of birds.
    if (l.production_group) cost = Math.round(scale(cost, whatIf.birds))
    if (l.section === 'housing') cost = Math.round(scale(cost, whatIf.construction))
    if (l.label_key?.startsWith('labour')) cost = Math.round(scale(cost, whatIf.labour))
    if (l.cost_type === 'capital') capital += cost
    else if (l.cost_type === 'pre_operating') preOperating += cost
    else if (l.cost_type === 'livestock') livestock += cost
    else monthlyLines += cost
  }
  for (const g of GROUPS) {
    const p = a.groups[g]
    if (p.birds === 0) continue
    if (p.chick_price_tzs === 0) missingPrices++
    missingPrices += p.feed_phases.filter((f) => f.price_per_kg_tzs === 0).length
    if (p.meat_share_pct > 0 && p.bird_price_tzs === 0) missingPrices++
    if (p.meat_share_pct < 100 && p.hen_share_pct > 0 && p.egg_price_tzs === 0) missingPrices++
  }
  livestock += list.reduce((s, f) => s + f.firstChickCost, 0)
  const contingency = Math.round((capital * a.contingency_pct) / 100)
  const upFront = capital + contingency + preOperating + livestock

  const months: BudgetResult['months'] = []
  let cumulative = -upFront, running = 0, deepest = 0, costsTotal = 0, revenueTotal = 0
  let breakEvenMonth: number | null = null
  for (let m = 0; m < MONTHS; m++) {
    const feed = list.reduce((s, f) => s + f.feedByMonth[m]!, 0), chicks = list.reduce((s, f) => s + f.laterChicksByMonth[m]!, 0)
    const costs = monthlyLines + feed + chicks
    const revenue = list.reduce((s, f) => s + f.revenueByMonth[m]!, 0)
    // Within a month costs are assumed to fall before revenue.
    deepest = Math.min(deepest, running - costs)
    running += revenue - costs
    cumulative += revenue - costs
    costsTotal += costs
    revenueTotal += revenue
    if (breakEvenMonth === null && revenueTotal > 0 && cumulative >= 0) breakEvenMonth = m + 1
    months.push({ costs, feed, chicks, revenue, net: revenue - costs, cumulative })
  }
  const monthlyOperating = Math.round(costsTotal / MONTHS)
  const workingCapital = -deepest || 0
  const reserve = monthlyOperating * a.reserve_months
  const firstDays = list.map((f) => f.firstRevenueDay).filter((d): d is number => d !== null)
  return {
    groups, capital, contingency, preOperating, livestock, monthlyOperating, workingCapital, reserve,
    totalFunding: upFront + workingCapital + reserve,
    firstRevenueDate: firstDays.length ? addDays(startDate, Math.min(...firstDays)) : null,
    months, breakEvenMonth, yearOperatingResult: revenueTotal - costsTotal, missingPrices,
  }
}

// ---------------------------------------------------------------- defaults

const phase = (name: string, from_day: number, to_day: number, g: number) => ({ name, from_day, to_day, g_per_bird_day: g, price_per_kg_tzs: 0 })
const common = { extra_pct: 3, chick_price_tzs: 0, feed_wastage_pct: 5, bird_price_tzs: 0, egg_price_tzs: 0, confidence: 'illustrative' as const, source: '' }

/**
 * Technical placeholders so the calculator has a shape to work with. They are
 * illustrative, are labelled so on screen, and are listed for expert review in
 * ASSUMPTIONS_AND_VALIDATION.md. Prices are deliberately blank.
 */
export function defaultAssumptions(birds: Record<Group, number>): BudgetAssumptions {
  return {
    bag_kg: 50, contingency_pct: 10, reserve_months: 3,
    groups: {
      chotara: {
        ...common, birds: birds.chotara, space_m2_per_bird: 0.3, mortality_pct: 8, mortality_days: 365,
        feed_phases: [phase('Starter', 0, 55, 35), phase('Grower', 56, 139, 75), phase('Adult', 140, 1000, 105)],
        meat_share_pct: 50, sale_age_days: 120, hen_share_pct: 100, lay_start_day: 160, lay_rate_pct: 45, repeat_cycles: false, downtime_days: 14,
      },
      kienyeji: {
        ...common, birds: birds.kienyeji, space_m2_per_bird: 0.3, mortality_pct: 10, mortality_days: 365,
        feed_phases: [phase('Starter', 0, 55, 30), phase('Grower', 56, 149, 60), phase('Adult', 150, 1000, 85)],
        meat_share_pct: 50, sale_age_days: 150, hen_share_pct: 100, lay_start_day: 180, lay_rate_pct: 30, repeat_cycles: false, downtime_days: 14,
      },
      broiler: {
        ...common, birds: birds.broiler, space_m2_per_bird: 0.11, mortality_pct: 5, mortality_days: 42,
        feed_phases: [phase('Starter', 0, 13, 35), phase('Grower', 14, 27, 95), phase('Finisher', 28, 1000, 150)],
        meat_share_pct: 100, sale_age_days: 42, hen_share_pct: 0, lay_start_day: 1000, lay_rate_pct: 0, repeat_cycles: true, downtime_days: 14,
      },
      layers: {
        ...common, birds: birds.layers, space_m2_per_bird: 0.18, mortality_pct: 7, mortality_days: 365,
        feed_phases: [phase('Chick starter', 0, 55, 35), phase('Grower', 56, 111, 70), phase('Pre-layer', 112, 132, 90), phase('Layer', 133, 1000, 115)],
        meat_share_pct: 0, sale_age_days: 540, hen_share_pct: 100, lay_start_day: 140, lay_rate_pct: 75, repeat_cycles: false, downtime_days: 21,
      },
    },
  }
}

export type LineSeed = Pick<BudgetLine, 'section' | 'label_key' | 'production_group' | 'cost_type' | 'quantity_milli' | 'unit' | 'notes'>

/** Starting lines with quantities derived from the plan. Every price starts as "missing". */
export function defaultLines(a: BudgetAssumptions): LineSeed[] {
  const out: LineSeed[] = []
  const add = (section: LineSeed['section'], cost_type: LineSeed['cost_type'], keys: string, quantity = 1, unit = 'lot', production_group: Group | null = null, notes = '') => {
    for (const label_key of keys.split(' ')) out.push({ section, cost_type, label_key, production_group, quantity_milli: toMilli(quantity), unit, notes })
  }
  add('land', 'capital', 'land_cost land_clearing land_drainage land_fence land_path land_water land_power land_lights land_biosecurity land_waste land_isolation')
  for (const g of GROUPS) {
    const p = a.groups[g]
    if (p.birds === 0) continue
    add('housing', 'capital', 'house_floor house_frame house_walls house_roof house_openings house_labour', floorArea(p), 'm²', g)
    add('equipment', 'capital', 'equip_feeders', Math.ceil(p.birds / 40), 'piece', g, 'Illustrative ratio: 1 per 40 birds. Confirm with the supplier.')
    add('equipment', 'capital', 'equip_drinkers', Math.ceil(p.birds / 60), 'piece', g, 'Illustrative ratio: 1 per 60 birds. Confirm with the supplier.')
    add('equipment', 'capital', 'equip_brooders', Math.ceil(p.birds / 500), 'piece', g, 'Illustrative ratio: 1 per 500 chicks. Confirm with the supplier.')
    if (p.meat_share_pct < 100) {
      const hens = Math.round(p.birds * (1 - p.meat_share_pct / 100) * (p.hen_share_pct / 100))
      add('equipment', 'capital', 'equip_nests', Math.ceil(hens / 5), 'piece', g, 'Illustrative ratio: 1 per 5 hens. Confirm with the supplier.')
    }
  }
  add('equipment', 'capital', 'equip_store equip_scale equip_sprayer equip_cleaning equip_trays equip_backup equip_fire equip_ppe')
  add('health', 'pre_operating', 'health_programme health_disinfect')
  add('health', 'monthly', 'health_vet health_biosecurity health_pest', 1, 'month')
  add('health', 'pre_operating', 'health_emergency')
  add('operations', 'livestock', 'chick_transport')
  add('operations', 'monthly', 'labour_permanent labour_casual ops_water ops_power ops_fuel ops_packaging ops_security ops_data ops_accounting ops_insurance ops_waste ops_repairs', 1, 'month')
  add('compliance', 'pre_operating', 'comp_registration comp_tax comp_business comp_livestock comp_movement comp_food comp_environment')
  return out
}

/**
 * New quantities for lines that still hold the calculated value after the plan
 * changes (more birds → more floor and feeders). Quantities a person typed are kept.
 */
export function resizedLines<T extends Pick<BudgetLine, 'label_key' | 'production_group' | 'quantity_milli'>>(before: BudgetAssumptions, after: BudgetAssumptions, lines: readonly T[]): { line: T; quantity_milli: number }[] {
  const key = (l: Pick<BudgetLine, 'label_key' | 'production_group'>) => `${l.label_key}/${l.production_group}`
  const old = new Map(defaultLines(before).map((l) => [key(l), l.quantity_milli]))
  const next = new Map(defaultLines(after).map((l) => [key(l), l.quantity_milli]))
  return lines.flatMap((line) => {
    if (!line.label_key || !line.production_group) return []
    const quantity_milli = next.get(key(line)) ?? 0
    return line.quantity_milli === (old.get(key(line)) ?? 0) && quantity_milli !== line.quantity_milli ? [{ line, quantity_milli }] : []
  })
}
