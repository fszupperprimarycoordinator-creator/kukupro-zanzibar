# Changelog

## 0.9.1
### Fixed
- Found on a real phone: with KukuPro open in two windows, say a browser tab and the installed app, one paused in the background could hold up the other for a minute at every save. A hidden window now lets go of the database and catches up when shown
- The first screen was silent after signing in. It now says that farms are being fetched, that this failed, or that no farm is linked to the number, and gives advice when it takes unusually long
- The trial check looked for a removed photo too soon. Supabase's file cache is cleared a moment after a delete, so the check now waits up to 90 seconds, and still fails if the photo stays

## 0.9.0 - 2026-12-22
### Added
- Daily log: speak or type a sentence, such as "Kuku watatu wamekufa, mayai mia mbili", and the app fills in deaths, culls, eggs and feed for you to check. It never saves by itself, and leaves out anything unclear
- Speaking uses the browser's own speech recognition. It asks for consent first, needs the internet, and may not know Kiswahili on every phone. Typing works everywhere, also offline
### Fixed
- The privacy text still said the app never uses location. The weather forecast of 0.8.0 can, after the user agrees. The text now says so, and explains the microphone

## 0.8.0 - 2026-12-22
Phase 4, first part, and an easier trial.

### Added
- Market prices: product, size, unit, kind of sale, place, date, source and certainty. The owner can mark one as checked; a wrong one is removed with a reason. Lines over 7, 30 or 90 days need prices from at least 3 days
- Weather readings, outdoors or inside a house
- Optional forecast from MET Norway. Off by default; each user agrees before a rounded position is sent; the last forecast stays readable offline with its time
- Two reports: market prices noted and weather readings
- Trial: `supabase/setup-all.sql`, one file to paste instead of ten, and a GitHub button that checks the trial server and publishes the app, so no computer is needed
- Server migration `0010`; phones and backups from earlier versions are upgraded automatically

## 0.7.0 - 2026-12-22
Phase 3, the farm map and 3D view.

### Added
- Farm map and 3D view of the real houses, flocks and warnings, with the same facts as a list
- Look inside a house, step through warnings, a walk round the houses that can be paused, and a look back at past days from the records
- Site arrangement: move, turn, resize, name, add and remove; by finger, mouse or keyboard
- The map takes over when a phone cannot show 3D; 3D also works offline
- Server migration `0009`; phones and backups from earlier versions are upgraded automatically

## 0.6.0 - 2026-12-22
Phase 2 complete; live trial prepared.

### Added
- Egg weights, and feed per kilogram of eggs once the records allow it
- Budget beside the money that really moved: start-up, finished months, month by month, and where the year would end if the rest goes to plan; also as a report
- `npm run check:server`: checks a trial Supabase project with the public key and two test numbers
- Step-by-step live trial in `docs/DEPLOYMENT.md`, needing no SMS account
- Server migration `0008`; phones and backups from earlier versions are upgraded automatically

## 0.5.0 - 2026-12-22
Phase 2, deposits, tasks and documents.

### Added
- Money paid to a supplier in advance, used up by that order's deliveries; money returned; alert for money left with a supplier
- Tasks, once or repeating, for a house or a person, with history and alerts
- Photos and PDFs on flocks, health records, orders, suppliers, expenses, sales and tasks; permits with expiry alerts
- Location and camera data removed from photos; files downloaded only when opened
- Tasks report, and photos and documents report; backups can include files
- Server migration `0007` with a private storage bucket; phones and backups from earlier versions are upgraded automatically

### Changed
- "Paid now" on a delivery pays only what a deposit does not cover

## 0.4.0 - 2026-12-22
Phase 2, purchasing.

### Added
- Suppliers, with where their details came from
- Orders for stock or chicks: draft, ordered, part deliveries, close or cancel with a reason, copy, send as text
- Delivery recorded into stock and cost in one step, with a shared delivery charge and a due date
- Balance per supplier, one payment over several purchases, correction of a payment
- Alerts for late orders, overdue supplier payments, and more received than ordered
- Suppliers, purchases and orders report
- Server migration `0006`; phones and backups from earlier versions are upgraded automatically

## 0.3.0 - 2026-12-22
Phase 2, growth.

### Added
- Sample weighing, together or one by one; average, daily gain and evenness
- Target weights by age with a source, chosen per flock, on a chart and as an alert
- Feed conversion in two stated methods, or the reason it cannot be calculated
- Growth report; feed and FCR report; hatch date can be entered after arrival
- Server migration `0005`; phones and backups from earlier versions are upgraded automatically

## 0.2.0 - 2026-12-22
Phase 2, health.

### Added
- Medicines and vaccines given, with withdrawal periods from a label or vet
- Block on selling birds or eggs during a withdrawal period, or a warning with a recorded reason if the owner chooses
- Health calendar, signs of illness, vet's findings; the vet role can now record these
- Stock lots with expiry warnings; vaccination and health register
- Server migration `0004`; phones and backups from 0.1 are upgraded automatically

## 0.1.0 - 2026-12-22
First working version: Phase 0 and the Phase 1 MVP.

### Added
- Setup, houses, flocks, daily log, stock, sales, expenses, budget, reports and settings in Kiswahili and English
- On-device database, offline start, sync queue, conflict screen, backup and restore
- Server schema, access rules and sync functions; local development server
- PDF and Excel exports; fictional demo farm
- Unit, integration and browser tests

### Fixed during testing
- A retry after a lost reply could overwrite another phone's edit
- Reports with dates in the first column crashed on the total row
- The demo farm showed half-loaded figures while being created
- Keyboard focus skipped the skip link, and was lost on closing a dialog
- The sync status link had no accessible name
- Zero amounts printed as "-0"
