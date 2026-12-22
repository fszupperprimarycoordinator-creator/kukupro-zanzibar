-- Suppliers and purchase orders. Safe to apply before phones have updated.

create table public.suppliers (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 120),
  supplies text[] not null check (supplies <@ array['chicks', 'feed', 'health', 'equipment', 'transport', 'other']),
  phone text not null check (char_length(phone) <= 40),
  area text not null check (char_length(area) <= 120),
  terms text not null check (char_length(terms) <= 300),
  source text not null check (char_length(source) <= 300),
  checked_on date,
  notes text not null check (char_length(notes) <= 1000),
  active boolean not null,
  unique (farm_id, id)
);
create index suppliers_sync on public.suppliers (farm_id, server_seq);

create table public.purchase_orders (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  order_no text not null check (char_length(order_no) between 1 and 40),
  supplier_id uuid not null,
  kind text not null check (kind in ('stock', 'chicks')),
  order_date date not null,
  expected_date date,
  status text not null check (status in ('draft', 'ordered', 'closed', 'cancelled')),
  close_reason text not null check (char_length(close_reason) <= 500),
  terms text not null check (char_length(terms) <= 300),
  notes text not null check (char_length(notes) <= 1000),
  -- [{ id, item_id | batch_id, quantity_milli, unit, unit_milli, unit_price_tzs | null }], checked by check_order()
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 50),
  unique (farm_id, id),
  check (expected_date is null or expected_date >= order_date),
  check (status not in ('closed', 'cancelled') or close_reason <> ''),
  foreign key (farm_id, supplier_id) references public.suppliers (farm_id, id)
);
create index purchase_orders_sync on public.purchase_orders (farm_id, server_seq);

alter table public.expenses add column supplier_id uuid, add column order_id uuid, add column due_date date,
  add foreign key (farm_id, supplier_id) references public.suppliers (farm_id, id),
  add foreign key (farm_id, order_id) references public.purchase_orders (farm_id, id);
alter table public.inventory_movements add column order_id uuid, add column order_line_id uuid,
  add foreign key (farm_id, order_id) references public.purchase_orders (farm_id, id),
  add check ((order_id is null) = (order_line_id is null)),
  add check (order_id is null or kind = 'purchase');

-- A correction made on a phone that does not know these columns still belongs to the same order.
create function public.fill_expense_links() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reverses_id is not null then
    select supplier_id, order_id, due_date into new.supplier_id, new.order_id, new.due_date
      from public.expenses where farm_id = new.farm_id and id = new.reverses_id;
  end if;
  return new;
end $$;
create trigger a_fill before insert on public.expenses for each row execute function public.fill_expense_links();
create function public.fill_stock_links() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reverses_id is not null then
    select order_id, order_line_id into new.order_id, new.order_line_id
      from public.inventory_movements where farm_id = new.farm_id and id = new.reverses_id;
  end if;
  return new;
end $$;
create trigger a_fill before insert on public.inventory_movements for each row execute function public.fill_stock_links();

-- Every line names something that exists in this farm and fits the kind of order.
create function public.check_order() returns trigger language plpgsql security definer set search_path = '' as $$
declare l jsonb;
begin
  for l in select value from jsonb_array_elements(new.lines) loop
    if (l ->> 'id')::uuid is null or l ->> 'unit' is null or char_length(l ->> 'unit') > 40
       or not coalesce((l ->> 'quantity_milli')::bigint between 1 and 10000000000, false)
       or not coalesce((l ->> 'unit_milli')::bigint between 1 and 10000000000, false)
       or not coalesce((l ->> 'unit_price_tzs')::bigint between 0 and 1000000000000, true) then raise exception 'invalid_order_line'; end if;
    if new.kind = 'stock' and (l ->> 'batch_id' is not null or not exists (select 1 from public.inventory_items where farm_id = new.farm_id and id = (l ->> 'item_id')::uuid))
       or new.kind = 'chicks' and (l ->> 'item_id' is not null or not exists (select 1 from public.flock_batches where farm_id = new.farm_id and id = (l ->> 'batch_id')::uuid))
    then raise exception 'invalid_order_line'; end if;
  end loop;
  return new;
end $$;
create trigger b_lines before insert or update on public.purchase_orders for each row execute function public.check_order();

-- A draft can be changed freely. Once ordered, what was ordered stays as it was.
create function public.guard_order() returns trigger language plpgsql set search_path = '' as $$
declare may_change text[] := array['status', 'close_reason', 'expected_date', 'notes', 'version', 'server_seq', 'received_at', 'updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  if old.status in ('closed', 'cancelled') then raise exception 'order_is_final'; end if;
  if new.kind <> old.kind then raise exception 'order_is_final'; end if;
  if old.status = 'ordered' and (new.status = 'draft' or to_jsonb(new) - may_change is distinct from to_jsonb(old) - may_change) then raise exception 'order_is_final'; end if;
  return new;
end $$;
create trigger a_guard before update on public.purchase_orders for each row execute function public.guard_order();

do $$
declare t text;
begin
  foreach t in array array['suppliers', 'purchase_orders'] loop
    execute format('create trigger z_stamp before insert or update on public.%I for each row execute function public.stamp_row()', t);
    execute format('create trigger audit after update on public.%I for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
  end loop;
end $$;
create policy read on public.suppliers for select using (public.my_role(farm_id) in ('owner', 'manager'));
create policy add on public.suppliers for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.suppliers for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));
-- Managers do not see what chicks cost (0002), so orders for chicks are the owner's.
create policy read on public.purchase_orders for select using (public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and kind = 'stock'));
create policy add on public.purchase_orders for insert with check (public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and kind = 'stock'));
create policy edit on public.purchase_orders for update using (public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and kind = 'stock'))
  with check (public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and kind = 'stock'));

create or replace function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events',
    'treatment_records','health_events','vaccination_events','weight_samples','breed_profiles','suppliers','purchase_orders'])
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
      and (p_schema >= 3 or relname not in ('weight_samples', 'breed_profiles'))
      and (p_schema >= 4 or relname not in ('suppliers', 'purchase_orders'));
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
