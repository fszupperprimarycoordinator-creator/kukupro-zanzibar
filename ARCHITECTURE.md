# Architecture

## Starting point
The repository was empty: nothing to reuse, no cloud account, no keys. The app therefore works fully without a cloud, and the cloud sits behind one small interface.

```
Screens (src/ui) ──> Commands (src/data/commands.ts) ──> IndexedDB on the phone
      ^                        |  same transaction             |
      └── live queries ────────┘                         queue of operations
                                                               |
Reports (src/reports) <── Rules (src/domain)          Sync (src/data/sync.ts)
                                                               |
                                              Postgres functions + row-level security
```

| Folder | Holds |
|---|---|
| `src/domain` | Calculations and validation. No screen, database or network code. |
| `src/data` | Local database, every write, sync, backup, demo farm |
| `src/reports` | One report structure that feeds the screen, PDF and Excel, so they agree |
| `src/ui` | Screens |
| `src/i18n` | Every string in both languages |
| `supabase/migrations` | Server schema, access rules, sync functions |
| `server` | Development stand-in for Supabase. Not for production. |

## Decisions
| Decision | Reason |
|---|---|
| React, TypeScript, Vite, installable web app | One codebase for phone and computer, no app store |
| IndexedDB (Dexie) is what screens read | The app behaves the same online and offline |
| Counts and stock are sums of ledger rows, never stored | A total cannot drift from its records |
| Corrections are reversal rows with a reason | History is kept |
| One user action = one local transaction = one queued operation | A sale never arrives without its stock movement |
| Money is whole TZS; quantities are whole thousandths | No rounding drift |
| Dates are farm-local days; timestamps are UTC | A round logged at 01:00 lands on the right day |
| Supabase-compatible Postgres | Login, database and access rules in one service; plain SQL, so it can move |
| Plain CSS with tokens instead of Tailwind | One small stylesheet was enough |
| Hash addresses (`#/flocks`) | Works on any static host and offline |
| Alerts are calculated, not stored | They clear themselves and cannot duplicate |

## Withdrawal periods
The rules are in `src/domain/health.ts`, calculated from the records each time.

- A treatment holds a rule for meat and one for eggs: **days**, **unknown** or **never**. New entries start at *unknown*, and unknown blocks sales.
- Days are counted after the last dose. With a last dose on the 1st and 5 days, sale is refused through the 6th and allowed on the 7th.
- The restriction follows birds moved to another flock, and then covers that whole flock.
- Eggs laid during the period stay blocked after it ends, until recorded as discarded.
- The farm setting is *never allow* (default) or *warn and ask for a reason*. The reason is kept with the sale and in the corrections history.
- **The server does not refuse such a sale.** A phone that was offline may have sold before it heard of the treatment. That sale really happened, so it is kept and shown as urgent instead. The block itself is in the app.
- A saved treatment cannot be edited, on the phone or the server. An unknown period can be filled in once. Anything else means cancelling with a reason and recording again.

## Security
- Row-level security on every table. The server decides by farm, role and, for workers, assigned house. The app only hides what the server would refuse.
- Ledgers reject update and delete, even from the owner.
- Server changes are written to a log clients cannot write to.
- The browser holds only the public key. No service-role key is used anywhere in the app.
- **Known exposure:** farm data and the login session are stored unencrypted on the phone. Anyone who can unlock the phone can open them. Use a screen lock. *Sign out* removes synced farms from the phone, and is refused while records are unsent.

| | Owner | Manager | Worker | Vet |
|---|---|---|---|---|
| Flocks | edit | edit | assigned houses | read |
| Daily log | yes | yes | assigned houses | no |
| Signs of illness | yes | yes | assigned houses | yes |
| Vet's findings, treatments, calendar | yes | yes | read, assigned houses | yes |
| Cancel a treatment | yes | yes | no | no |
| Stock and sales | yes | yes | no | no |
| Expenses, budget, profit | yes | no | no | no |
| Team, corrections history | yes | no | no | no |

`buyer` and `sysadmin` exist on the server with no access to records, and have no screens yet.

## Known limits
- The main script is about 190 kB compressed, above Vite's 500 kB uncompressed warning. It is cached after the first visit. PDF and Excel code load only when used.
- Every screen reads all of a farm's records. This is fine for years of a four-house farm; it has not been tested at much larger sizes.
- `npm audit` reports issues only in build tools, none in shipped packages.
