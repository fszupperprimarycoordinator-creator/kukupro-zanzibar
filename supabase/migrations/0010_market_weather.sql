-- Prices people noted at markets, and weather read on the farm. Safe to apply before phones have updated.
create table public.price_observations (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  observed_on date not null,
  product text not null check (product in ('live_bird', 'dressed_bird', 'eggs', 'spent_hen', 'chick', 'feed', 'manure', 'other')),
  detail text not null check (char_length(detail) <= 120),
  unit text not null check (unit in ('bird', 'kg', 'tray', 'egg', 'bag', 'piece')),
  price_tzs bigint not null check (price_tzs between 1 and 1000000000000),
  level text not null check (level in ('farm_gate', 'wholesale', 'retail')),
  market text not null check (char_length(market) between 1 and 120),
  source_kind text not null check (source_kind in ('seen', 'told', 'published')),
  source text not null check (char_length(source) <= 300),
  confidence text not null check (confidence in ('sure', 'unsure')),
  status text not null check (status in ('reported', 'checked', 'void')),
  checked_by uuid, checked_on date,
  void_reason text not null check (char_length(void_reason) <= 500),
  notes text not null check (char_length(notes) <= 1000),
  unique (farm_id, id),
  check (source_kind = 'seen' or source <> ''),
  check (product <> 'other' or detail <> ''),
  check ((checked_by is null) = (checked_on is null)),
  check (status <> 'checked' or checked_by is not null),
  check (status = 'void' or void_reason = ''), check (status <> 'void' or void_reason <> '')
);
create index price_observations_sync on public.price_observations (farm_id, server_seq);

create table public.weather_observations (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  observed_on date not null,
  observed_time text not null check (observed_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Null: outdoors. A reading taken inside belongs to one house.
  house_id uuid,
  temperature_c numeric(4, 1) check (temperature_c between 0 and 60),
  humidity_pct integer check (humidity_pct between 0 and 100),
  rain text check (rain in ('none', 'light', 'heavy')),
  notes text not null check (char_length(notes) <= 1000),
  status text not null check (status in ('active', 'void')),
  void_reason text not null check (char_length(void_reason) <= 500),
  unique (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  check (temperature_c is not null or humidity_pct is not null or rain is not null),
  check (house_id is null or rain is null),
  check ((status = 'void') = (void_reason <> ''))
);
create index weather_observations_sync on public.weather_observations (farm_id, server_seq);

-- What was seen never changes. It can be checked by the owner, or cancelled with a reason.
create function public.guard_price() returns trigger language plpgsql set search_path = '' as $$
declare fixed text[] := array['status', 'checked_by', 'checked_on', 'void_reason', 'version', 'server_seq', 'received_at', 'updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'reported' or new.checked_by is not null then raise exception 'price_is_final'; end if;
    return new;
  end if;
  if old.status = 'void' or to_jsonb(new) - fixed <> to_jsonb(old) - fixed or new.status = 'reported' then raise exception 'price_is_final'; end if;
  if (new.checked_by, new.checked_on) is distinct from (old.checked_by, old.checked_on) then
    if new.status <> 'checked' or old.status <> 'reported' or new.checked_by is distinct from auth.uid() or public.my_role(new.farm_id) <> 'owner' then raise exception 'price_check_owner'; end if;
  end if;
  return new;
end $$;
create trigger a_guard before insert or update on public.price_observations for each row execute function public.guard_price();

create function public.guard_weather() returns trigger language plpgsql set search_path = '' as $$
declare fixed text[] := array['status', 'void_reason', 'version', 'server_seq', 'received_at', 'updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  if old.status = 'void' or to_jsonb(new) - fixed <> to_jsonb(old) - fixed then raise exception 'weather_is_final'; end if;
  return new;
end $$;
create trigger a_guard before update on public.weather_observations for each row execute function public.guard_weather();

do $$
declare t text;
begin
  foreach t in array array['price_observations', 'weather_observations'] loop
    execute format('create trigger z_stamp before insert or update on public.%I for each row execute function public.stamp_row()', t);
    execute format('create trigger audit after update on public.%I for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
  end loop;
end $$;
create policy read on public.price_observations for select using (public.my_role(farm_id) in ('owner', 'manager'));
create policy add on public.price_observations for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.price_observations for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy read on public.weather_observations for select using (
  public.my_role(farm_id) in ('owner', 'manager', 'vet') or (public.my_role(farm_id) = 'worker' and (house_id is null or public.sees_house(farm_id, house_id))));
create policy add on public.weather_observations for insert with check (
  public.my_role(farm_id) in ('owner', 'manager') or (public.my_role(farm_id) = 'worker' and status = 'active' and (house_id is null or public.sees_house(farm_id, house_id))));
create policy edit on public.weather_observations for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));

create or replace function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events',
    'treatment_records','health_events','vaccination_events','weight_samples','breed_profiles','suppliers','purchase_orders','tasks','task_events','documents','egg_weight_samples','site_layouts','price_observations','weather_observations'])
$$;

-- An app that does not know a table must not receive it (see 0004).
create or replace function public.pull_changes(p_farm_id uuid, p_since bigint, p_limit integer default 500, p_schema integer default 1) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare query text; page jsonb; n integer; lim integer := least(greatest(p_limit, 1), 1000);
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  select string_agg(format('(select %1$L::text as tbl, server_seq, to_jsonb(t) as rec from public.%1$I t where farm_id = $1 and server_seq > $2%2$s order by server_seq limit $3)', relname,
      -- An older app would count money a supplier returned as income.
      case when p_schema < 5 and relname = 'payments' then ' and order_id is null' else '' end), ' union all ')
    into query from pg_catalog.pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and public.is_synced_table(relname)
      and (p_schema >= 2 or relname not in ('treatment_records', 'health_events', 'vaccination_events'))
      and (p_schema >= 3 or relname not in ('weight_samples', 'breed_profiles'))
      and (p_schema >= 4 or relname not in ('suppliers', 'purchase_orders'))
      and (p_schema >= 5 or relname not in ('tasks', 'task_events', 'documents'))
      and (p_schema >= 6 or relname <> 'egg_weight_samples')
      and (p_schema >= 7 or relname <> 'site_layouts')
      and (p_schema >= 8 or relname not in ('price_observations', 'weather_observations'));
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
