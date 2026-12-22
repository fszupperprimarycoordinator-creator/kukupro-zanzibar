import { db, newId } from './db'
import * as c from './commands'
import { labelsFor } from './labels'
import { addDays, today } from '../domain/dates'
import { toMilli } from '../domain/units'
import { starterLayout } from '../domain/layout'
import { GROUPS } from '../domain/schemas'
import type { Translate } from '../i18n'

/**
 * A FICTIONAL farm for trying the app. Every name, price and count is invented.
 * It goes through the same commands as real data, is flagged is_demo, is
 * labelled on every screen and export, and can never be uploaded.
 */
// One transaction: the farm appears complete or not at all.
export const createDemoFarm = (userId: string, t: Translate): Promise<string> => db.transaction('rw', db.tables, () => build(userId, t))

async function build(userId: string, t: Translate): Promise<string> {
  const now = today()
  const labels = labelsFor(t)
  const farmId = await c.createFarm(userId, {
    name: 'Demo: Shamba la Mfano', island: 'unguja', district: 'Demo', tenure: 'lease', area_m2: 6000, construction_standard: 'standard', production_system: 'semi_intensive',
    water_available: true, electricity_available: true, planned_start: addDays(now, -200), birds: { chotara: 1000, kienyeji: 1000, broiler: 1000, layers: 1000 }, ...labels,
  }, { demo: true })
  const actor = { userId, farmId }
  const of = <T,>(rows: T[], find: (r: T) => boolean) => rows.find(find)!
  const batches = await db.flock_batches.where('farm_id').equals(farmId).toArray()
  const items = await db.inventory_items.where('farm_id').equals(farmId).toArray()
  const batch = (g: string) => of(batches, (b) => b.production_group === g)
  const feed = labels.labels.feeds.map((n) => of(items, (i) => i.name === n))

  const arrivals = { layers: 170, chotara: 75, broiler: 24 } as const
  for (const [g, days] of Object.entries(arrivals)) {
    await c.recordArrival(actor, { batchId: batch(g).id, date: addDays(now, -days), received: { layers: 990, chotara: 1000, broiler: 1010 }[g as 'layers'], hatchDate: addDays(now, -days), chickCost: 2_000_000, transportCost: 100_000, paid: true, method: 'mobile_money' })
  }
  const buy = (n: number, bags: number, price: number, days: number) => c.recordStock(actor, { itemId: feed[n]!.id, kind: 'purchase', quantityMilli: toMilli(bags * 50), entered: String(bags), unit: labels.labels.bag, date: addDays(now, -days), batchId: null, cost: bags * price, supplier: 'Demo supplier (fictional)', paid: true, method: 'cash', lot: '', expiryDate: null, notes: '' })
  await buy(1, 60, 60_000, 15)
  await buy(2, 40, 58_000, 15)

  // Purchasing: an invented supplier with a part delivery on credit, and an order for chicks.
  const supplier = await c.saveSupplier(actor, null, { name: 'Demo supplier (fictional)', supplies: ['feed'], phone: '', area: 'Demo', terms: '', source: 'Fictional demo entry', checked_on: null, notes: '', active: true })
  const hatchery = await c.saveSupplier(actor, null, { name: 'Demo hatchery (fictional)', supplies: ['chicks'], phone: '', area: 'Demo', terms: '', source: 'Fictional demo entry', checked_on: null, notes: '', active: true })
  const order = newId(), line = newId()
  await c.saveOrder(actor, order, { supplier_id: supplier, kind: 'stock', order_date: addDays(now, -12), expected_date: addDays(now, -2), terms: '', notes: '', lines: [{ id: line, item_id: feed[2]!.id, batch_id: null, quantity_milli: toMilli(30), unit: labels.labels.bag, unit_milli: 50_000, unit_price_tzs: 58_000 }] }, true)
  await c.receiveOrder(actor, { id: newId(), orderId: order, date: addDays(now, -9), lines: [{ lineId: line, quantityMilli: toMilli(20), entered: '20', cost: 1_160_000, lot: '', expiryDate: null }], deliveryCharge: 0, paid: false, method: 'cash', dueDate: addDays(now, 5), notes: '' })
  await c.saveOrder(actor, newId(), { supplier_id: hatchery, kind: 'chicks', order_date: addDays(now, -6), expected_date: addDays(now, 14), terms: '', notes: '', lines: [{ id: newId(), item_id: null, batch_id: batch('kienyeji').id, quantity_milli: toMilli(1_030), unit: t('unit.bird'), unit_milli: 1000, unit_price_tzs: 2_000 }] }, true)

  const [chickOrder] = (await db.purchase_orders.where('farm_id').equals(farmId).toArray()).filter((o) => o.kind === 'chicks')
  await c.payDeposit(actor, { orderId: chickOrder!.id, amount: 500_000, date: addDays(now, -5), method: 'mobile_money', reference: '' })

  // Tasks and one document. The PDF is a blank page made here.
  const task = (title: string, due: number, repeat: number | null, house: string | null, urgent = false) => c.saveTask(actor, null, { title, notes: '', due_date: addDays(now, due), repeat_days: repeat, house_id: house, assigned_to: null, urgent })
  const cleaning = await task(t('demo.task_clean'), -6, 3, batch('layers').house_id)
  await c.finishTask(actor, { id: newId(), taskId: cleaning, date: addDays(now, -3), note: '' })
  await task(t('demo.task_repair'), -1, null, batch('broiler').house_id)
  await task(t('demo.task_plan'), 5, null, null)
  const page = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'
  await c.addDocument(actor, newId(), { title: 'Demo permit (fictional)', kind: 'permit', doc_date: addDays(now, -345), expiry_date: addDays(now, 20), notes: '' }, null, { data: new TextEncoder().encode(page).buffer as ArrayBuffer, mime: 'application/pdf' })

  // Two weeks of rounds, with a fixed pattern so the demo is the same every time.
  for (let ago = 14; ago >= 1; ago--) {
    const date = addDays(now, -ago)
    const round = (g: string, deaths: number, item: number, kg: number, eggs: number | null) => c.saveDailyLog(actor, {
      id: newId(), batchId: batch(g).id, date, deaths, suspectedCause: '', culls: 0, feeds: [{ itemId: feed[item]!.id, quantityMilli: toMilli(kg), entered: String(kg), unit: 'kg' }],
      water: 'ok', waterLitres: null, eggs: eggs === null ? null : { total: eggs, cracked: 6 + (ago % 4), dirty: 5, rejected: ago % 3 }, observations: '', healthNote: '',
    })
    await round('layers', ago % 5 === 0 ? 1 : 0, 2, 112, 690 + ((ago * 37) % 45))
    await round('chotara', ago % 4 === 0 ? 1 : 0, 1, 74, null)
    await round('broiler', ago % 3 === 0 ? 2 : 1, 1, 60 + (14 - ago) * 4, null)
  }
  await c.saveDailyLog(actor, { id: newId(), batchId: batch('broiler').id, date: now, deaths: 8, suspectedCause: '', culls: 0, feeds: [], water: 'ok', waterLitres: null, eggs: null, observations: '', healthNote: '' })
  const hotel = await c.saveBuyer(actor, null, { name: 'Demo Hotel (fictional)', kind: 'hotel', phone: '', area: 'Demo', notes: '', active: true })
  const eggSale = (ago: number, trays: number, buyerId: string | null, paid: number, dueAgo: number | null) => c.createSale(actor, {
    id: newId(), buyerId, date: addDays(now, -ago), dueDate: dueAgo === null ? null : addDays(now, -dueAgo), charges: 0, paid, method: 'cash', reference: '', delivery: '', notes: '',
    lines: [{ product: 'eggs', description: '', batchId: null, quantityMilli: toMilli(trays), unit: labels.labels.tray, eggsPerUnit: 30, birds: 0, unitPrice: 9_000, discount: 0 }],
  })
  await eggSale(9, 80, hotel, 720_000, null)
  await eggSale(5, 100, hotel, 400_000, 1)
  await eggSale(1, 60, null, 540_000, null)
  await c.addExpense(actor, { expense_date: addDays(now, -3), category: 'labour', description: '', supplier: '', amount_tzs: 600_000, batch_id: null, treatment: 'operating' }, true, 'cash')

  // Growth: invented weights and an invented target.
  const target = await c.saveProfile(actor, null, { name: 'Demo target (fictional)', production_group: 'broiler', points: [[10, 220, 320], [17, 500, 680], [24, 880, 1120], [42, 1800, 2200]].map(([age_days, low_g, high_g]) => ({ age_days: age_days!, low_g: low_g!, high_g: high_g! })), source: 'Fictional demo figure', checked_on: null, status: 'illustrative', notes: '', active: true })
  await c.chooseProfile(actor, batch('broiler').id, target)
  const weigh = (ago: number, average: number) => c.recordWeighing(actor, { id: newId(), batchId: batch('broiler').id, date: addDays(now, -ago), scale: '', observer: '', notes: '', weightsG: Array.from({ length: 30 }, (_, i) => Math.round(average * (0.86 + ((i * 7) % 29) / 100))), birds: 0, totalG: 0 })
  await weigh(14, 280)
  await weigh(7, 600)
  await weigh(0, 1020)
  for (const [ago, grams] of [[13, 1_740], [6, 1_776]] as const) await c.recordEggWeight(actor, { id: newId(), batchId: batch('layers').id, date: addDays(now, -ago), eggs: 30, totalG: grams, scale: '', notes: '' })

  await c.saveLayout(actor, starterLayout(await db.houses.where('farm_id').equals(farmId).toArray(), 6000, newId))

  // Market prices and weather readings, all invented.
  const seen = (ago: number, product: c.PriceInput['product'], unit: c.PriceInput['unit'], price: number, told = false) => c.recordPrice(actor, newId(), {
    observed_on: addDays(now, -ago), product, detail: '', unit, price_tzs: price, level: 'retail', market: 'Demo market (fictional)', source_kind: told ? 'told' : 'seen', source: told ? 'Demo trader (fictional)' : '', confidence: told ? 'unsure' : 'sure', notes: '' })
  for (const [ago, price] of [[26, 9_000], [19, 9_500], [12, 9_200], [5, 9_800], [2, 10_000]] as const) await seen(ago, 'eggs', 'tray', price)
  await seen(33, 'live_bird', 'bird', 13_000, true)
  for (const [ago, inside, temperature, humidity] of [[1, false, 31.5, 78], [1, true, 32.5, 80], [0, false, 30.5, 74]] as const) await c.recordWeather(actor, newId(), { observed_on: addDays(now, -ago), observed_time: '06:30', house_id: inside ? batch('broiler').house_id : null, temperature_c: temperature, humidity_pct: humidity, rain: inside ? null : 'none', notes: 'Demo reading (fictional)' })

  // Health: every product, day count and vet here is invented, to show how the sales block works.
  const course = (g: string, product: string, category: 'medicine' | 'vaccine', first: number, last: number, w: c.Withdrawal) => c.recordTreatment(actor, {
    batchId: batch(g).id, category, product, purpose: '', startDate: addDays(now, -first), lastDate: addDays(now, -last), dose: '', givenBy: '', lot: '', expiryDate: null, reaction: '', used: null, planId: null, nextDue: null, ...w,
  })
  await course('broiler', 'Demo medicine (fictional)', 'medicine', 3, 1, { meat_rule: 'days', meat_days: 5, egg_rule: 'never', egg_days: null, source: 'label', source_ref: 'Demo label (fictional)' })
  await course('chotara', 'Demo vaccine (fictional)', 'vaccine', 1, 1, { meat_rule: 'unknown', meat_days: null, egg_rule: 'unknown', egg_days: null, source: 'unknown', source_ref: '' })
  await c.recordHealthEvent(actor, { batch_id: batch('broiler').id, event_date: addDays(now, -3), kind: 'signs', severity: 'moderate', symptoms: ['less_feed', 'weak'], affected_birds: 12, isolated: true, notes: '', professional: '', credentials: '', diagnosis: '', plan: '' })
  await c.savePlan(actor, null, { batch_id: batch('layers').id, kind: 'vaccine', title: 'Demo vaccine (fictional)', due_date: addDays(now, 4), protocol_ref: 'Demo programme (fictional)', responsible: '', notes: '' })

  // Fictional budget prices, marked "illustrative" on screen.
  const budget = of(await db.budget_versions.where('farm_id').equals(farmId).toArray(), (b) => b.active)
  const prices = { chotara: [1_800, 14_000, 400], kienyeji: [2_000, 17_000, 500], broiler: [2_000, 9_500, 0], layers: [3_000, 8_000, 350] } as const
  const assumptions = structuredClone(budget.assumptions)
  for (const g of GROUPS) {
    const p = assumptions.groups[g]
    ;[p.chick_price_tzs, p.bird_price_tzs, p.egg_price_tzs] = [...prices[g]]
    p.source = 'Fictional demo figure'
    p.feed_phases.forEach((f) => { f.price_per_kg_tzs = 1_200 })
  }
  await c.saveBudget(actor, budget.id, { assumptions })
  const unitPrice = (l: { section: string; unit: string; cost_type: string }) => (l.section === 'housing' ? 9_000 : l.unit === 'piece' ? 18_000 : l.cost_type === 'monthly' ? 150_000 : 400_000)
  for (const l of await db.budget_line_items.where('farm_id').equals(farmId).toArray()) {
    await db.budget_line_items.update(l.id, { unit_price_tzs: unitPrice(l), confidence: 'illustrative', source: 'Fictional demo figure' })
  }
  return farmId
}
