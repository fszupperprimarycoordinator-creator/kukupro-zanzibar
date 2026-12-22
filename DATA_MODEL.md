# Data model

Source of truth: `supabase/migrations/` on the server and `src/domain/schemas.ts` (the same shapes, validated on the phone).

## Rules for every farm table
- The phone creates the `id` (UUID), so records can be made offline.
- `farm_id` is on every row. References are to `(farm_id, id)` pairs, so a row **cannot point into another farm**.
- `created_at/by` and `updated_at/by` are recorded. The server sets `version` (for conflicts) and `server_seq` (for downloading changes, indexed per farm).
- **Nothing is deleted.** Items are deactivated, sales voided, and ledger rows reversed. There are no cascading deletes.
- `reverses_id` is unique, so a row can be corrected only once.
- Text lengths, number ranges and allowed values are checked by the database too.

## Tables
| Table | Kind | Holds | Extra rules |
|---|---|---|---|
| `farms` | editable | Name, place, site size, settings | Demo farms are refused by the server |
| `farm_memberships` | editable | Person, role, assigned houses | One per user per farm; at least one owner stays |
| `houses` | editable | Group, area, capacity | |
| `flock_batches` | editable | Code, house, source, dates, status | One flock per house unless allowed; duplicate codes refused by the app |
| `buyers` | editable | Contact and type | |
| `inventory_items` | editable | Unit, pack size, reorder level | |
| `sales` | editable to void | Receipt, buyer, dates, total | Buyer required when not fully paid |
| `budget_versions` | editable | Start date and assumptions (JSON, validated by the app) | |
| `budget_line_items` | editable | Quantity, price, confidence | A supplier quote needs a source and date |
| `treatment_records` | fixed once saved | Medicine or vaccine given, doses, lot, withdrawal rules and their source | A stated period needs a source. Unknown can be filled in once; can be cancelled |
| `health_events` | fixed once saved | Signs seen, or a professional's findings | A diagnosis needs a named professional; can be cancelled |
| `vaccination_events` | editable | Health calendar: due date, programme, responsible person | Products need a programme or instruction |
| `breed_profiles` | editable | Target weight range by age, source, status | Needs a source; "checked" needs a date |
| `weight_samples` | ledger | Birds weighed, total grams, each weight if taken one by one | 10 g to 15 kg per bird; the weights must add up to the total |
| `egg_weight_samples` | ledger | Eggs weighed together, total grams | 20 g to 120 g per egg |
| `site_layouts` | editable | Plot size, and the place, size and turn of each thing on the site (JSON, in cm) | One per farm; each house on it must belong to the farm |
| `price_observations` | checked or void | A price seen on a day at a place, with source and certainty | The facts never change; only an owner may check; owner and manager only |
| `weather_observations` | void only | Temperature, humidity, rain; outdoors or in one house | Workers see outdoors and their own houses |
| `suppliers` | editable | Contact, what they supply, terms, where the details came from | Duplicate names refused by the app |
| `purchase_orders` | editable | Supplier, dates, status, lines (JSON: item or flock, quantity, unit, price) | Lines are fixed once ordered; closed and cancelled are final. Chick orders are for the owner only |
| `daily_flock_logs` | append-only | Date, water, notes | |
| `bird_movements` | ledger | Every change in bird numbers | Quantity positive; the kind gives the sign |
| `egg_production_logs` | ledger | Total, cracked, dirty, rejected | Parts cannot exceed total |
| `inventory_movements` | ledger | Every change in stock, lot, expiry | A delivery points to its order line |
| `sale_items` | append-only | Product, quantity, price | Line total recalculated by the database |
| `expenses` | ledger | Amount, category, treatment | `operating`, `stock`, `capital` or `opening_stock`. May point to a supplier and order, with a due date |
| `payments` | ledger | Money in or out | Belongs to exactly one sale, expense or order. On an order: a deposit (out) or money returned (in) |
| `tasks` | editable | What, where, for whom, due, repeat | House and person are fixed; the app cancels the task and makes a new one. Cancelled is final |
| `task_events` | ledger | Each time a task was done | What is due next is calculated from these |
| `documents` | editable to void | Title, type, dates, the record it belongs to | Visible to whoever can see that record. Void is final and deletes the file |
| `audit_events` | append-only | Reason, before and after | |
| `sync_operations` | server only | IDs already applied | Makes retries harmless |
| `server_audit_log` | server only | Every change the server made | Clients cannot write to it |

The files themselves are in the private storage bucket `farm-files`, named `<farm>/<document>`.

On the phone only: `files` (photos and PDFs), `ops` (queue of unsent operations) and `kv` (language, session, setup draft, sync position).

## Required entities and where they are
| Entity in the brief | Now |
|---|---|
| users | Login service (`auth.users`) |
| farm_sites | Fields on `farms`; a table comes with several sites. The arrangement is in `site_layouts` |
| feed_types, feed_batches, feed_inventory_movements, feed_consumption | `inventory_items` (feed) and `inventory_movements` (lot, and flock when issued) |
| egg_inventory_movements | `inventory_movements` on the Eggs item |
| water_logs | Fields on `daily_flock_logs` |
| suppliers | `suppliers`. Expenses also keep the name as it was |
| alerts | Calculated on screen, not stored |
| cash_flow_forecasts | Calculated from the budget version, and compared with `payments` |
| app_settings | `farms` fields and phone `kv` |
| veterinary_visits | `health_events` of kind `professional`; a planned visit is a calendar check |
| purchase_orders | `purchase_orders`; received quantities and balances are calculated from the ledgers |
| tasks | `tasks`, `task_events` |
| documents | `documents`, and the storage bucket `farm-files` |
| market_price_observations | **Planned, Phase 4** |

## Changing the schema
Server: add a new numbered file in `supabase/migrations/`. Phone: add a new version in `src/data/db.ts`; Dexie upgrades existing data. Never edit a released version of either.
