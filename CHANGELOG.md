# Changelog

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
