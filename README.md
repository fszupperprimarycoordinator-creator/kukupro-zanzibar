# KukuPro Zanzibar

Poultry farm management for a phone with unreliable internet, in Kiswahili and English. Money is in TZS. Built around four groups: Chotara, Kienyeji, Broiler and Layers.

**Status: Phase 0, the Phase 1 MVP, Phase 2, Phase 3 and the first part of Phase 4 (market prices and weather).** The server check passes on a live Supabase trial project. Not yet tried with real SMS or on real phones. Not yet built: the AI advisor. The app lists it as "Coming later". See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

## What works
- Farm setup that can be left and resumed; houses and flocks; bird arrivals
- Daily log: deaths, culls, feed, eggs, water and notes, all fully offline
- Live bird count and stock calculated from ledgers that cannot be edited, only corrected with a reason
- Feed and stock, buyers, sales, part payments, receipts, expenses, profit and loss, cash
- Start-up budget with a confidence label on each price, 12-month forecast, scenarios and what-if
- Health records, a vaccination calendar, vet's findings, and **a block on selling birds or eggs during a medicine withdrawal period**. The days always come from a label or vet; the app never supplies them
- Sample weighing, daily gain, evenness, your own target weights, and **feed conversion (FCR) only when the records support it**; otherwise the app says what is missing
- Egg weights, and feed per kilogram of eggs
- **The budget beside the money that really moved**, month by month
- **Market prices** your farm has noted, each with its date, place and source, and a line only where there is enough to show one
- **Speak or type a sentence** to fill in the daily log, in Kiswahili or English; you check it before anything is saved
- **Weather:** readings taken on the farm, and an optional forecast from MET Norway that is off until you accept its terms and each user agrees
- **Farm map and 3D view** of your own site, coloured by today's warnings, with a look inside each house and back in time. It works offline, and the map takes over where 3D cannot run
- Suppliers, orders, part deliveries, and **what is owed to each supplier**; an order can be sent as text. The app suggests no suppliers or prices
- **Money paid to a supplier in advance**, used up by that order's deliveries, and money returned
- Tasks, once or repeating, for a person or a house, with a history of who did them
- Photos and PDFs on flocks, health records, orders, expenses, sales and tasks; permits with an expiry warning. **Only people who can see the record can see its photos, and location data is removed**
- Warnings for due health events, active withdrawal periods and stock near its expiry date
- Sixteen reports, exported as PDF and Excel
- Optional cloud sync between phones, with a conflict screen and access by role
- Backup to a file and restore; a clearly labelled fictional demo farm

## Run it
Needs Node.js 22 or later.

```bash
npm ci
```
```bash
npm run dev
```
Open the address it prints. No account or key is needed. Choose **Try the demo farm** to look around.

### With sync, on one computer
This uses an embedded Postgres with the real migrations. It is for development only.

```bash
DATA_DIR=.dev-data npm run dev:server
```
In a second terminal:
```bash
VITE_SUPABASE_URL=http://localhost:54329 VITE_SUPABASE_ANON_KEY=dev npm run dev
```
Sign in under Settings with any phone number. The code is printed in the first terminal; no SMS is sent.

### On a live Supabase project
Follow the trial in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). It needs no SMS account, and `npm run check:server` tests the project for you. You can also do it all from a phone, with one SQL file and a GitHub button.

## Test

```bash
npm test
```
```bash
npm run test:e2e
```
`npm test` runs calculation, database, sync and permission tests against real Postgres. `npm run test:e2e` builds the app and drives it in Chromium, including offline restart and two phones. On a new machine, run `npx playwright install chromium` first.

## Build
```bash
npm run build
```
The result is static files in `dist/`. To try it: `npm run preview`. Offline start only works in a build, not in `npm run dev`.

`npm run examples` rewrites the sample exports in [examples/](examples/), all from the fictional demo farm.

## Documents
- [ARCHITECTURE.md](ARCHITECTURE.md): how it is put together and why
- [DATA_MODEL.md](DATA_MODEL.md): tables and rules
- [docs/OFFLINE_SYNC.md](docs/OFFLINE_SYNC.md): what happens offline, on reconnect and in a conflict
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): going live, backup and restore, outside services and approvals
- [ASSUMPTIONS_AND_VALIDATION.md](ASSUMPTIONS_AND_VALIDATION.md): **figures and wording an expert must check**
- [CHANGELOG.md](CHANGELOG.md)
