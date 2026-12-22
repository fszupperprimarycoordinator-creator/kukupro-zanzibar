# Implementation plan

Status on 2026-12-22. `[x]` built and tested, `[~]` partly, `[ ]` not started.

## Phase 0: foundation
- [x] Repository inspected (empty), architecture and schema written
- [x] Design tokens, navigation, both languages
- [x] Migrations, local database, tests
- [~] Login and roles: tested on the local server and by the live trial check, **not with real SMS**

## Phase 1: run the farm in 2D
- [x] Setup, houses, flocks, daily log, bird-count integrity
- [x] Editable start-up budget, scenarios, what-if
- [x] Feed and stock, sales, expenses, reports, exports
- [x] Offline queue, sync status, conflicts
- [~] Kiswahili: complete, but needs a fluent reviewer

## Phase 2: production and finance depth
- [x] Eggs, buyer balances, profit by flock and farm, corrections history (done early)
- [x] Lots and expiry, with a warning 30 days ahead
- [x] Health events, vaccination calendar, vet's findings, **medicine withdrawal block on sales**
- [x] Weighing, growth against a chosen target, and FCR
- [x] Egg weight samples, and feed per kilogram of eggs
- [x] Suppliers, purchase orders, deliveries and supplier balances
- [x] Deposits paid to a supplier before delivery, and money returned
- [~] Tasks, documents and photos: tested on the local server and by the live trial check, **not with a real phone camera**
- [x] Forecast against actual cash

## Phase 3: 3D farm
- [x] Layout editor; scene, map and list linked to the real houses; look inside; warnings; walk; look back
- [x] 2D map when 3D is not possible; 3D saved for offline use
- [~] Performance: measured on a computer without a graphics card only (docs/PERFORMANCE_3D.md), **not on a real Android phone**
- [ ] Weather in the scene: needs the live forecast first; left out until then

## Phase 4: Zanzibar intelligence
- [x] Market price observations with date, place, source and checking
- [x] Supplier directory: the farm's own list, with source and date checked (built in Phase 2). No supplier is ever suggested
- [x] Weather readings by hand
- [~] Forecast from MET Norway: built from its published format and tested with made-up answers, **never tried on the live service**, because its terms must first be accepted by the person in charge
- [ ] Heat warnings: need limits reviewed by a vet
- [~] Kiswahili voice entry in the daily log: built, and tested with a stand-in microphone; **not yet tried with a real voice or phone**
- [ ] AI advisor: needs a decision on provider, cost and consent
- [ ] Marketplace or cooperative (optional)

## Phase 5: expansion
- [ ] Several sites, hatchery, contract farming, SMS/USSD

## The 20 acceptance tests
| # | Test | Status | Where |
|---|---|---|---|
| 1 | Create farm with four groups | Pass | e2e/farm, commands |
| 2 | Setup saved and resumed | Pass | e2e/farm |
| 3 | Budget lines edit and recalculate | Pass | e2e/farm, domain |
| 4 | Capital, operating and working capital separate | Pass | e2e/farm, domain |
| 5 | Unverified price looks different from a quote | Pass | e2e/farm |
| 6 | Flock with unique code in a house | Pass | commands |
| 7 | Deaths change the count once | Pass | commands, e2e/farm |
| 8 | Negative count refused clearly | Pass | commands, e2e/farm |
| 9 | Retry does not duplicate | Pass | sync |
| 10 | Two devices, safe conflict | Pass | conflicts, e2e/sync |
| 11 | Log survives restart offline | Pass | e2e/farm, commands |
| 12 | Feed reduced once and reconciles | Pass | commands, domain |
| 13 | FCR hidden without data | Pass | growth, e2e/growth. Gives the reason instead of a figure |
| 14 | Hen-day % states its basis | Pass | domain |
| 15 | Withdrawal warning or block | Pass | health, e2e/health. Only as good as the treatments and days people enter |
| 16 | Sale updates receipt, balance and stock | Pass | commands, e2e/farm |
| 17 | No double counting in P&L and cash | Pass | domain |
| 18 | Access limited by farm and role | Pass | roles, e2e/sync |
| 19 | 3D selection and fallback | Pass | layout, e2e/farm3d |
| 20 | Exports hold period, currency, totals, notes | Pass | reports, e2e/farm |

Also tested: layout and automated accessibility rules on every screen in both languages at 360 px, keyboard use, damaged backup files, date boundaries, records from another farm, upgrading a phone from 0.1 and 0.2, restoring a 0.1 backup. Not tested: real phones, low memory, screen readers.

## Risks
| Risk | Response |
|---|---|
| A treatment is never recorded, so nothing is blocked | The app cannot know. Staff need to be told to record every medicine |
| Starting figures are wrong for local strains | Labelled illustrative; expert review before use |
| Unsent records lost with a phone | Sync state always visible; file backup |
| Live Supabase behaves differently from the local server | Trial steps in docs/DEPLOYMENT.md and `npm run check:server`, before real data |
