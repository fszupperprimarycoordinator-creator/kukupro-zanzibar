// Joins all migrations into one file to paste into Supabase's SQL Editor. Run after adding a migration: npm run trial:sql
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', 'supabase')
export function trialSql(): string {
  const files = readdirSync(join(root, 'migrations')).sort()
  return `-- MADE BY "npm run trial:sql" FROM supabase/migrations. Do not edit.
-- For a NEW, EMPTY project: paste everything into the SQL Editor and press Run, once.
-- If any part fails, nothing is kept.
begin;
do $$ begin
  if to_regclass('public.farms') is not null then raise exception 'KukuPro tables already exist here. Nothing was changed.'; end if;
end $$;
${files.map((f) => `\n-- ======== ${f}\n${readFileSync(join(root, 'migrations', f), 'utf8').trim()}\n`).join('')}
commit;
`
}
if (process.argv[1] === import.meta.filename) { writeFileSync(join(root, 'setup-all.sql'), trialSql()); console.log('Wrote supabase/setup-all.sql') }
