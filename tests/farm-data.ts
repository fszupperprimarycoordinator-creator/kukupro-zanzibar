import { db } from '../src/data/db'
import type { FarmData } from '../src/reports/build'
/** Everything the reports read, for one farm on the current test device. */
export async function loadFarm(farmId: string): Promise<FarmData> {
  const of = (name: string) => db.table(name).where('farm_id').equals(farmId).toArray()
  const [houses, batches, logs, birds, eggs, items, stock, buyers, sales, saleItems, expenses, payments, budgets, budgetLines, treatments, healthEvents, plans, weights, profiles, suppliers, orders, members, tasks, taskEvents, documents, eggWeights, layouts, prices, weather] = await Promise.all(
    ['houses', 'flock_batches', 'daily_flock_logs', 'bird_movements', 'egg_production_logs', 'inventory_items', 'inventory_movements', 'buyers', 'sales', 'sale_items', 'expenses', 'payments', 'budget_versions', 'budget_line_items', 'treatment_records', 'health_events', 'vaccination_events', 'weight_samples', 'breed_profiles', 'suppliers', 'purchase_orders', 'farm_memberships', 'tasks', 'task_events', 'documents', 'egg_weight_samples', 'site_layouts', 'price_observations', 'weather_observations'].map(of))
  return { farm: (await db.farms.get(farmId))!, houses, batches, logs, birds, eggs, items, stock, buyers, sales, saleItems, expenses, payments, budgets, budgetLines, treatments, healthEvents, plans, weights, profiles, suppliers, orders, members, tasks, taskEvents, documents, eggWeights, layouts, prices, weather, pendingChanges: await db.ops.where('farm_id').equals(farmId).count() } as FarmData
}
