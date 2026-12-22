-- Health records, treatments with withdrawal periods, and the health calendar.
-- Safe to apply before phones have updated: columns the older app does not send
-- are filled in here.

alter table public.farms add column withdrawal_policy text not null default 'block' check (withdrawal_policy in ('block', 'warn'));
alter table public.sales add column withdrawal_note text not null default '' check (char_length(withdrawal_note) <= 500);

create table public.treatment_records (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  category text not null check (category in ('medicine', 'vaccine')),
  product text not null check (char_length(product) between 1 and 120),
  purpose text not null check (char_length(purpose) <= 300),
  start_date date not null,
  last_date date not null,
  dose text not null check (char_length(dose) <= 500),
  given_by text not null check (char_length(given_by) <= 120),
  lot text not null check (char_length(lot) <= 80),
  expiry_date date,
  reaction text not null check (char_length(reaction) <= 1000),
  item_id uuid,
  meat_rule text not null check (meat_rule in ('days', 'unknown', 'never')),
  meat_days integer check (meat_days between 0 and 1000),
  egg_rule text not null check (egg_rule in ('days', 'unknown', 'never')),
  egg_days integer check (egg_days between 0 and 1000),
  source text not null check (source in ('label', 'vet', 'unknown')),
  source_ref text not null check (char_length(source_ref) <= 200),
  status text not null check (status in ('active', 'void')),
  void_reason text not null check (char_length(void_reason) <= 500),
  unique (farm_id, id),
  check (last_date >= start_date),
  check ((meat_rule = 'days') = (meat_days is not null)),
  check ((egg_rule = 'days') = (egg_days is not null)),
  -- A stated period must say where it comes from.
  check ((meat_rule = 'unknown' and egg_rule = 'unknown') or (source <> 'unknown' and source_ref <> '')),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, item_id) references public.inventory_items (farm_id, id)
);
create index treatment_records_sync on public.treatment_records (farm_id, server_seq);

create table public.health_events (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  event_date date not null,
  kind text not null check (kind in ('signs', 'professional')),
  severity text not null check (severity in ('mild', 'moderate', 'severe')),
  symptoms text[] not null check (symptoms <@ array['sudden_death','less_feed','less_water','weak','breathing','diarrhoea','swelling','skin','lame','nervous','egg_drop','other']),
  affected_birds integer check (affected_birds between 0 and 10000000),
  isolated boolean not null,
  notes text not null check (char_length(notes) <= 2000),
  professional text not null check (char_length(professional) <= 120),
  credentials text not null check (char_length(credentials) <= 200),
  diagnosis text not null check (char_length(diagnosis) <= 500),
  plan text not null check (char_length(plan) <= 2000),
  status text not null check (status in ('active', 'void')),
  void_reason text not null check (char_length(void_reason) <= 500),
  unique (farm_id, id),
  -- Only a named professional's entry can hold a diagnosis or treatment plan.
  check (case kind when 'professional' then professional <> '' else professional = '' and diagnosis = '' and plan = '' end),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id)
);
create index health_events_sync on public.health_events (farm_id, server_seq);

create table public.vaccination_events (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  kind text not null check (kind in ('vaccine', 'medicine', 'check')),
  title text not null check (char_length(title) between 1 and 120),
  due_date date not null,
  protocol_ref text not null check (char_length(protocol_ref) <= 300),
  responsible text not null check (char_length(responsible) <= 120),
  notes text not null check (char_length(notes) <= 1000),
  status text not null check (status in ('planned', 'done', 'cancelled')),
  done_date date,
  treatment_id uuid,
  unique (farm_id, id),
  check (kind = 'check' or protocol_ref <> ''),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, treatment_id) references public.treatment_records (farm_id, id)
);
create index vaccination_events_sync on public.vaccination_events (farm_id, server_seq);

alter table public.inventory_movements add column treatment_id uuid,
  add foreign key (farm_id, treatment_id) references public.treatment_records (farm_id, id);

-- Rows from an app version without the new columns arrive with nulls.
create function public.fill_farm() returns trigger language plpgsql set search_path = '' as $$
begin new.withdrawal_policy := coalesce(new.withdrawal_policy, 'block'); return new; end $$;
create trigger a_fill before insert on public.farms for each row execute function public.fill_farm();
create function public.fill_sale() returns trigger language plpgsql set search_path = '' as $$
begin new.withdrawal_note := coalesce(new.withdrawal_note, ''); return new; end $$;
create trigger a_fill before insert on public.sales for each row execute function public.fill_sale();

-- The recorded override is part of a finalized sale.
create or replace function public.guard_sale() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'void' then raise exception 'sale_is_void'; end if;
  if (new.receipt_no, new.sale_date, new.charges_tzs, new.total_tzs, new.withdrawal_note) is distinct from
     (old.receipt_no, old.sale_date, old.charges_tzs, old.total_tzs, old.withdrawal_note) then raise exception 'sale_is_final'; end if;
  return new;
end $$;

-- What was given, to whom and when never changes. An unknown withdrawal period can be
-- filled in once, and an owner or manager can cancel a record that was entered wrongly.
create function public.guard_treatment() returns trigger language plpgsql set search_path = '' as $$
declare may_change text[] := array['status', 'void_reason', 'version', 'server_seq', 'received_at', 'updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  if old.status = 'void' then raise exception 'treatment_is_void'; end if;
  if old.meat_rule = 'unknown' then may_change := may_change || array['meat_rule', 'meat_days', 'source', 'source_ref']; end if;
  if old.egg_rule = 'unknown' then may_change := may_change || array['egg_rule', 'egg_days', 'source', 'source_ref']; end if;
  if to_jsonb(new) - may_change is distinct from to_jsonb(old) - may_change then raise exception 'treatment_is_final'; end if;
  if new.status = 'void' and auth.uid() is not null and coalesce(public.my_role(new.farm_id), '') not in ('owner', 'manager') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return new;
end $$;
create function public.guard_health_event() returns trigger language plpgsql set search_path = '' as $$
declare may_change text[] := array['status', 'void_reason', 'version', 'server_seq', 'received_at', 'updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  if old.status = 'void' or to_jsonb(new) - may_change is distinct from to_jsonb(old) - may_change then raise exception 'health_event_is_final'; end if;
  return new;
end $$;
create trigger a_guard before update on public.treatment_records for each row execute function public.guard_treatment();
create trigger a_guard before update on public.health_events for each row execute function public.guard_health_event();

do $$
declare t text;
begin
  foreach t in array array['treatment_records', 'health_events', 'vaccination_events'] loop
    execute format('create trigger z_stamp before insert or update on public.%I for each row execute function public.stamp_row()', t);
    execute format('create trigger audit after update on public.%I for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('create policy read on public.%I for select using (public.sees_batch(farm_id, batch_id))', t);
  end loop;
end $$;

-- Workers report signs in their own houses. Vets add findings, treatments, periods and calendar entries.
create policy add on public.health_events for insert with check (
  status = 'active' and (public.my_role(farm_id) in ('owner', 'manager', 'vet')
    or (public.my_role(farm_id) = 'worker' and kind = 'signs' and public.sees_batch(farm_id, batch_id))));
create policy edit on public.health_events for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));
do $$
declare t text;
begin
  foreach t in array array['treatment_records', 'vaccination_events'] loop
    execute format('create policy add on public.%I for insert with check (public.my_role(farm_id) in (''owner'', ''manager'', ''vet''))', t);
    execute format('create policy edit on public.%I for update using (public.my_role(farm_id) in (''owner'', ''manager'', ''vet'')) with check (public.my_role(farm_id) in (''owner'', ''manager'', ''vet''))', t);
  end loop;
end $$;
create policy add_vet on public.audit_events for insert with check (public.my_role(farm_id) = 'vet' and table_name in ('treatment_records', 'vaccination_events'));

create or replace function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events',
    'treatment_records','health_events','vaccination_events'])
$$;

-- An app that does not state its schema (0.1) cannot store health tables, and would
-- stop downloading if it received them. It gets everything else; after updating, the
-- app clears its position and fetches the farm again, health records included.
drop function public.pull_changes(uuid, bigint, integer);
create function public.pull_changes(p_farm_id uuid, p_since bigint, p_limit integer default 500, p_schema integer default 1) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare query text; page jsonb; n integer; lim integer := least(greatest(p_limit, 1), 1000);
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  select string_agg(format('(select %1$L::text as tbl, server_seq, to_jsonb(t) as rec from public.%1$I t where farm_id = $1 and server_seq > $2 order by server_seq limit $3)', relname), ' union all ')
    into query from pg_catalog.pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and public.is_synced_table(relname)
      and (p_schema >= 2 or relname not in ('treatment_records', 'health_events', 'vaccination_events'));
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
