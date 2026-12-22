# Deployment, backup and restore

> **Tried on a live Supabase trial project on 2026-12-22:** `supabase/setup-all.sql` ran in one go, all 14 checks of `npm run check:server` passed, and the GitHub button published the app. **Not yet tried:** real SMS, real phones and cameras, and more than a few users.

## Device only
Run `npm run build` and put `dist/` on any static host with HTTPS (HTTPS is required for offline use). No server is needed. Each phone then keeps its own separate farm.

## Trial with sync (no SMS account needed)
Use a **separate trial project**. The check leaves a small farm behind, and test numbers let anyone who knows the code sign in.

1. **Create the project** at supabase.com. Choose the region with care: farm data and phone numbers are stored there. Keep the database password out of this folder.
2. **Create the tables**, either way:
   - SQL Editor: paste and run each file in `supabase/migrations`, from `0001` to `0010`, in order. Or, on a new empty project, paste the single file `supabase/setup-all.sql` once; it holds the same and keeps nothing if any part fails.
   - Or from this folder (it asks for the project's ID and database password):
     ```bash
     npx supabase link
     ```
     ```bash
     npx supabase db push
     ```
   Choose one way and stay with it: `db push` does not know what was pasted.

   `0007` also creates the storage bucket `farm-files`; keep it private. Never run `supabase/dev/bootstrap.sql`, and never `supabase config push`: `supabase/config.toml` is for local use and holds placeholders.
3. **Turn on phone login:** Authentication > Sign In / Providers > Phone. An SMS provider must be filled in, but invented values are accepted, because test numbers never get an SMS. Under test phone numbers add two, each with a 6-digit code you choose, and set an expiry date. Numbers go without `+`.
4. **Fill in `.env.local`** (copy `.env.example`; git ignores it). The project's API settings show the URL and the **publishable** (or `anon`) key. Never use the secret or `service_role` key.
5. **Run the check.** It takes under a minute and stops at the first problem, saying what to do:
   ```bash
   npm run check:server
   ```
   It uses the app's own sync code to check sign-in, sync between two phones, photos, that a worker sees no money, and that strangers and signed-out visitors are refused.
6. **Try it on phones.** Publish as below and sign in with the test numbers:
   - create a farm; see it on a second phone
   - record a death in flight mode, reconnect, and see it counted once
   - photograph something for a flock and open it on the second phone
   - open the 3D farm on your cheapest phone: turn it, scroll the page past it, look inside a house, then again in flight mode
   - in the daily log, press *Speak or type a sentence* and say one in Kiswahili, on Android and on iPhone
   - sign in as a worker; other houses and money must not be visible

### The same without a computer
GitHub can run the check and publish the app for you. Steps 1 to 3 above stay the same; on a phone, open `supabase/setup-all.sql` on GitHub, press *Copy raw file*, and paste it into Supabase's SQL Editor.

**One address per app.** On GitHub Pages all your repositories share one address (`name.github.io`). If another installable app of yours is at its root, that app answers for this one too, on every phone that has it. Then host the `dist` folder at an address of its own instead. Found on a real phone on 2026-12-22; the trial app now runs on Vercel, published by hand, so the GitHub button does not update it.

1. In this repository: Settings > Pages > Source: **GitHub Actions**.
2. Settings > Secrets and variables > Actions > **Variables**: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the publishable key). Supabase shows both under **Connect** at the top of the project. Both are public in any web app.
3. On the same page, **Secrets**: add `CHECK_PHONE_1`, `CHECK_PHONE_2` and `CHECK_CODE`, the test numbers and their code.
4. Actions > **Trial** > Run workflow. It checks the server, and publishes only if every check passes. The address appears at the end of the run.

The published page is open to anyone who knows the address, but farm data needs a sign-in. The run's log is public too, because this repository is; GitHub hides the secrets in it.

## Weather forecast (optional)
Off until you turn it on. Read https://docs.api.met.no/doc/TermsOfService first: the service requires a person in charge to accept them. Then set `VITE_WEATHER` to `met_norway` (in `.env.local`, or as a variable in GitHub) and publish again. Use a real web address, not `localhost`. Each user still has to agree on their own phone before a position is sent.

## Real use with sync
1. Create a new project for real records and repeat steps 1 and 2 above.
2. Connect an SMS provider that delivers to Tanzanian networks. Set a rate limit and a spending cap. **Add no test numbers here.**
3. Build with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set, and publish `dist/`:
   ```bash
   npm run build
   ```
4. Sign in on real phones on each network your team uses, and practise a restore, before relying on it.
5. Never put the secret or service-role key in this app or in any `VITE_` variable. `VITE_` values are public.

**Updates:** run new migrations **first**, then publish the new `dist/`. Phones offer the update and apply it when the user agrees. Add database changes as a new numbered migration, never by editing an old one. Phones may stay offline on the old version for weeks, so keep server changes compatible with it. Phones still on 0.1 keep syncing after `0004`, but do not receive health records and **do not block sales**, so update every phone. Phones on 0.4 or older do not receive tasks, documents or supplier deposits, so their "owed" figure is too high until they update. Phones on 0.5 do not receive egg weights, phones on 0.6 do not receive the site arrangement, and phones on 0.7 do not receive market prices or weather readings.

## Backup and restore
**One farm:** Settings > *Save backup file*, then *Restore a backup file* on another device. The file holds private prices and buyer details in plain text, and the photos on that phone if you include them. Photos never opened on that phone are not in it.

**Server:** turn on the provider's scheduled backups and also keep a copy elsewhere:
```bash
pg_dump "$DATABASE_URL" --schema=public --schema=auth --format=custom --file=kukupro.dump
```
**This does not include photos and PDFs.** They are files in the bucket `farm-files`; copy that bucket too.

Practise the restore on a **new, empty** project and compare bird counts before relying on it. This server procedure has not been rehearsed here; the file backup is covered by tests.

## Outside services needed for production
Prices change, so confirm them with the provider.

| Service | Needed for | Key | Cost |
|---|---|---|---|
| Static hosting and a domain | Everyone | none in the app | Often free or low; domain yearly |
| Supabase (or own Postgres, login and file storage) | Sync and team | URL and public key | Free tier and paid plans; check backup terms, and the storage and download allowance for photos |
| MET Norway forecast (optional) | Weather screen | none | Free open data; its terms apply |
| Speech recognition (optional) | Speaking a daily log | none | Built into the phone's browser; its maker may receive the sound |
| SMS provider | Login codes | Held in Supabase, not the app | Per message |

No maps, AI, mobile-money or messaging service is connected. Payments are recorded by hand.

## Approvals and reviews before real use
- Veterinarian: how the app counts withdrawal days (after the last dose, sale from the following day) and its advice wording
- Veterinarian or livestock officer: feed, space, mortality and laying figures; the FCR method and any target weights
- Fluent Kiswahili speaker, ideally from Zanzibar: all wording
- The responsible Zanzibar authorities: the permit checklist, whose items are prompts and not legal advice
- Someone qualified on Tanzanian data protection: phone numbers, buyer details and photos of people, and hosting outside the country
- An accountant, if the reports will be used for tax or loans
