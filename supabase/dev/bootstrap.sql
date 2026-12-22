-- LOCAL DEVELOPMENT AND TESTS ONLY. Supabase already provides all of this.
-- Recreates the few objects the migrations depend on, so they can run on a
-- plain Postgres (embedded PGlite) exactly as they would in a real project.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), phone text unique, created_at timestamptz default now());
create function auth.jwt() returns jsonb language sql stable as
$$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as
$$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
