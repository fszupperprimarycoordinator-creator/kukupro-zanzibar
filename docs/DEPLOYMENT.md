# Deployment, backup and restore

> The app and migrations are tested against embedded Postgres and a local stand-in. **They have not been run on a live Supabase project, and no SMS has been sent.** Do step 4 before trusting it with real records.

## Device only
Run `npm run build` and put `dist/` on any static host with HTTPS (HTTPS is required for offline use). No server is needed. Each phone then keeps its own separate farm.

## With sync
1. Create a Supabase project. Consider the region: farm data and phone numbers are stored there.
2. Run `supabase/migrations/0001`, `0002`, `0003`, `0004`, `0005`, `0006` and `0007` in order. `0007` also creates the private storage bucket `farm-files`; keep it private. **Never run `supabase/dev/bootstrap.sql`**; Supabase already has what it creates.
3. Turn on phone login and connect an SMS provider that delivers to Tanzanian networks. Set a rate limit and a spending cap.
4. Build with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set, publish `dist/`, then check on real phones:
   - sign in as owner; create a farm; see it on a second phone
   - record a death offline, reconnect, and see it counted once
   - add a photo to a flock, and open it on the second phone; remove it, and check it is gone from the bucket
   - sign in as a worker and confirm other houses and money are not visible
5. Never put the service-role key in this app or in any `VITE_` variable. `VITE_` values are public.

**Updates:** run new migrations **first**, then publish the new `dist/`. Phones offer the update and apply it when the user agrees. Add database changes as a new numbered migration, never by editing an old one. Phones may stay offline on the old version for weeks, so keep server changes compatible with it. Phones still on 0.1 keep syncing after `0004`, but do not receive health records and **do not block sales**, so update every phone. Phones on 0.4 or older do not receive tasks, documents or supplier deposits, so their "owed" figure is too high until they update.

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
| SMS provider | Login codes | Held in Supabase, not the app | Per message |

No weather, maps, AI, mobile-money or messaging service is connected. Payments are recorded by hand.

## Approvals and reviews before real use
- Veterinarian: how the app counts withdrawal days (after the last dose, sale from the following day) and its advice wording
- Veterinarian or livestock officer: feed, space, mortality and laying figures; the FCR method and any target weights
- Fluent Kiswahili speaker, ideally from Zanzibar: all wording
- The responsible Zanzibar authorities: the permit checklist, whose items are prompts and not legal advice
- Someone qualified on Tanzanian data protection: phone numbers, buyer details and photos of people, and hosting outside the country
- An accountant, if the reports will be used for tax or loans
