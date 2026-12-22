-- Weighings and target growth curves. Safe to apply before phones have updated.

create table public.weight_samples (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  sample_date date not null,
  method text not null check (method in ('group', 'individual')),
  birds integer not null check (birds between 1 and 100000),
  total_g bigint not null,
  weights_g integer[] not null check (cardinality(weights_g) <= 500 and 10 <= all (weights_g) and 15000 >= all (weights_g)),
  scale text not null check (char_length(scale) <= 120),
  observer text not null check (char_length(observer) <= 120),
  notes text not null check (char_length(notes) <= 1000),
  reverses_id uuid unique,
  unique (farm_id, id),
  check (total_g between birds::bigint * 10 and birds::bigint * 15000),
  check (case method when 'group' then cardinality(weights_g) = 0 else cardinality(weights_g) = birds end),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, reverses_id) references public.weight_samples (farm_id, id)
);
create index weight_samples_sync on public.weight_samples (farm_id, server_seq);

create table public.breed_profiles (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 120),
  production_group text not null check (production_group in ('chotara', 'kienyeji', 'broiler', 'layers')),
  -- [{ "age_days", "low_g", "high_g" }], checked in detail by the app
  points jsonb not null check (jsonb_typeof(points) = 'array' and jsonb_array_length(points) between 1 and 60),
  source text not null check (char_length(source) between 1 and 300),
  checked_on date,
  status text not null check (status in ('illustrative', 'user_entered', 'verified')),
  notes text not null check (char_length(notes) <= 1000),
  active boolean not null,
  unique (farm_id, id),
  check (status <> 'verified' or checked_on is not null)
);
create index breed_profiles_sync on public.breed_profiles (farm_id, server_seq);

alter table public.flock_batches add column growth_profile_id uuid,
  add foreign key (farm_id, growth_profile_id) references public.breed_profiles (farm_id, id);

-- The stored total must be the sum of the individual weights.
create function public.check_weights() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.method = 'individual' and new.total_g <> (select sum(w) from unnest(new.weights_g) w) then raise exception 'weights_mismatch'; end if;
  return new;
end $$;
create trigger a_weights before insert on public.weight_samples for each row execute function public.check_weights();
create trigger a_reversal before insert on public.weight_samples for each row execute function public.check_reversal('batch_id', 'sample_date', 'method', 'birds', 'total_g', 'weights_g');
create trigger audit after update on public.breed_profiles for each row execute function public.audit_row();

do $$
declare t text;
begin
  foreach t in array array['weight_samples', 'breed_profiles'] loop
    execute format('create trigger z_stamp before insert or update on public.%I for each row execute function public.stamp_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
  end loop;
end $$;
grant update on public.breed_profiles to authenticated;

create policy read on public.weight_samples for select using (public.sees_batch(farm_id, batch_id));
create policy add on public.weight_samples for insert with check (
  public.my_role(farm_id) in ('owner', 'manager')
  or (public.my_role(farm_id) = 'worker' and reverses_id is null and public.sees_batch(farm_id, batch_id)));
create policy read on public.breed_profiles for select using (public.my_role(farm_id) in ('owner', 'manager', 'worker', 'vet'));
create policy add on public.breed_profiles for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.breed_profiles for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));

create or replace function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events',
    'treatment_records','health_events','vaccination_events','weight_samples','breed_profiles'])
$$;

-- An app that does not know a table must not receive it (see 0004).
create or replace function public.pull_changes(p_farm_id uuid, p_since bigint, p_limit integer default 500, p_schema integer default 1) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare query text; page jsonb; n integer; lim integer := least(greatest(p_limit, 1), 1000);
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  select string_agg(format('(select %1$L::text as tbl, server_seq, to_jsonb(t) as rec from public.%1$I t where farm_id = $1 and server_seq > $2 order by server_seq limit $3)', relname), ' union all ')
    into query from pg_catalog.pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and public.is_synced_table(relname)
      and (p_schema >= 2 or relname not in ('treatment_records', 'health_events', 'vaccination_events'))
      and (p_schema >= 3 or relname not in ('weight_samples', 'breed_profiles'));
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
