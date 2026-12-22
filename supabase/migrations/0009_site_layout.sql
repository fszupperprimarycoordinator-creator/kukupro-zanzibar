-- Site plan for the farm map and the 3D view. Safe to apply before phones have updated.
create table public.site_layouts (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  width_cm integer not null check (width_cm between 500 and 100000),
  depth_cm integer not null check (depth_cm between 500 and 100000),
  -- [{ id, kind, house_id | null, name, x_cm, y_cm, width_cm, depth_cm, turn_deg }], sizes checked in detail by the app
  objects jsonb not null check (jsonb_typeof(objects) = 'array' and jsonb_array_length(objects) <= 80 and pg_column_size(objects) < 65536),
  unique (farm_id, id)
);
create index site_layouts_sync on public.site_layouts (farm_id, server_seq);

-- One plan per farm, and every house on it belongs to that farm.
create function public.check_layout() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext(new.farm_id::text));
    if exists (select 1 from public.site_layouts where farm_id = new.farm_id) then raise exception 'layout_exists'; end if;
  end if;
  if exists (select 1 from jsonb_array_elements(new.objects) o
    where (o ->> 'kind' = 'house') is distinct from (o ->> 'house_id' is not null)
      or (o ->> 'house_id' is not null and not exists (select 1 from public.houses h where h.farm_id = new.farm_id and h.id = (o ->> 'house_id')::uuid)))
  then raise exception 'layout_house'; end if;
  return new;
end $$;
create trigger b_layout before insert or update on public.site_layouts for each row execute function public.check_layout();
create trigger z_stamp before insert or update on public.site_layouts for each row execute function public.stamp_row();
create trigger audit after update on public.site_layouts for each row execute function public.audit_row();
alter table public.site_layouts enable row level security;
revoke all on public.site_layouts from anon, authenticated;
grant select, insert, update on public.site_layouts to authenticated;
create policy read on public.site_layouts for select using (public.my_role(farm_id) in ('owner', 'manager', 'worker', 'vet'));
create policy add on public.site_layouts for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.site_layouts for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));

create or replace function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events',
    'treatment_records','health_events','vaccination_events','weight_samples','breed_profiles','suppliers','purchase_orders','tasks','task_events','documents','egg_weight_samples','site_layouts'])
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
      and (p_schema >= 7 or relname <> 'site_layouts');
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
