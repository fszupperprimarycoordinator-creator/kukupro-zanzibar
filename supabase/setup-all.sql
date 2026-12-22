-- MADE BY "npm run trial:sql" FROM supabase/migrations. Do not edit.
-- For a NEW, EMPTY project: paste everything into the SQL Editor and press Run, once.
-- If any part fails, nothing is kept.
begin;
do $$ begin
  if to_regclass('public.farms') is not null then raise exception 'KukuPro tables already exist here. Nothing was changed.'; end if;
end $$;

-- ======== 0001_core_schema.sql
-- KukuPro Zanzibar: core schema.
-- Every farm-owned row carries farm_id, and every reference is a composite
-- (farm_id, id) foreign key, so a row can never point into another farm.
-- version and server_seq are set by triggers (0002), never by clients.

create sequence public.sync_seq;

-- Demo farms are fictional and are never accepted by the server.
create table public.farms (
  id uuid primary key,
  farm_id uuid not null,
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 120),
  island text not null check (island in ('unguja', 'pemba', 'other')),
  district text not null check (char_length(district) <= 120),
  timezone text not null check (char_length(timezone) between 1 and 60),
  currency text not null check (currency = 'TZS'),
  tenure text not null check (tenure in ('owned', 'lease', 'other', 'undecided')),
  area_m2 integer check (area_m2 between 0 and 10000000),
  construction_standard text not null check (construction_standard in ('basic', 'standard', 'improved')),
  production_system text not null check (production_system in ('intensive', 'semi_intensive', 'free_range')),
  water_available boolean not null,
  electricity_available boolean not null,
  planned_start date,
  mortality_alert_pct numeric not null check (mortality_alert_pct between 0 and 100),
  is_demo boolean not null check (not is_demo),
  unique (farm_id, id),
  check (farm_id = id)
);
create index farms_sync on public.farms (farm_id, server_seq);

create table public.farm_memberships (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  user_id uuid,
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  display_name text not null check (char_length(display_name) between 1 and 120),
  role text not null check (role in ('owner', 'manager', 'worker', 'vet', 'buyer', 'sysadmin')),
  house_ids uuid[] not null default '{}',
  active boolean not null,
  unique (farm_id, id),
  unique (farm_id, user_id)
);
create index farm_memberships_sync on public.farm_memberships (farm_id, server_seq);

create table public.houses (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 120),
  production_group text not null check (production_group in ('chotara', 'kienyeji', 'broiler', 'layers')),
  floor_area_m2 integer check (floor_area_m2 between 0 and 10000000),
  capacity integer check (capacity between 0 and 10000000),
  allow_multiple_batches boolean not null,
  notes text not null check (char_length(notes) <= 1000),
  active boolean not null,
  unique (farm_id, id)
);
create index houses_sync on public.houses (farm_id, server_seq);

create table public.flock_batches (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  code text not null check (char_length(code) between 1 and 40),
  house_id uuid not null,
  production_group text not null check (production_group in ('chotara', 'kienyeji', 'broiler', 'layers')),
  breed text not null check (char_length(breed) <= 120),
  supplier text not null check (char_length(supplier) <= 120),
  source_ref text not null check (char_length(source_ref) <= 120),
  hatch_date date,
  arrival_date date,
  birds_ordered integer not null check (birds_ordered between 0 and 10000000),
  extra_birds integer not null check (extra_birds between 0 and 10000000),
  males integer check (males between 0 and 10000000),
  females integer check (females between 0 and 10000000),
  status text not null check (status in ('planned', 'active', 'closed', 'archived')),
  planned_output_date date,
  notes text not null check (char_length(notes) <= 2000),
  unique (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id)
);
create index flock_batches_sync on public.flock_batches (farm_id, server_seq);

create table public.daily_flock_logs (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  log_date date not null,
  water_status text not null check (water_status in ('ok', 'low', 'problem', 'not_checked')),
  water_litres integer check (water_litres between 0 and 10000000),
  observations text not null check (char_length(observations) <= 2000),
  health_note text not null check (char_length(health_note) <= 2000),
  unique (farm_id, id),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id)
);
create index daily_flock_logs_sync on public.daily_flock_logs (farm_id, server_seq);

create table public.buyers (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 120),
  kind text not null check (kind in ('hotel', 'restaurant', 'shop', 'wholesaler', 'supermarket', 'individual', 'other')),
  phone text not null check (char_length(phone) <= 40),
  area text not null check (char_length(area) <= 120),
  notes text not null check (char_length(notes) <= 1000),
  active boolean not null,
  unique (farm_id, id)
);
create index buyers_sync on public.buyers (farm_id, server_seq);

create table public.sales (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  receipt_no text not null check (char_length(receipt_no) between 1 and 40),
  buyer_id uuid,
  sale_date date not null,
  due_date date,
  charges_tzs bigint not null check (charges_tzs between 0 and 1000000000000),
  total_tzs bigint not null check (total_tzs between 0 and 1000000000000),
  delivery text not null check (char_length(delivery) <= 500),
  notes text not null check (char_length(notes) <= 1000),
  status text not null check (status in ('final', 'void')),
  void_reason text not null check (char_length(void_reason) <= 500),
  unique (farm_id, id),
  foreign key (farm_id, buyer_id) references public.buyers (farm_id, id)
);
create index sales_sync on public.sales (farm_id, server_seq);

-- Append-only ledger: corrections are reversal rows, never edits.
create table public.bird_movements (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  kind text not null check (kind in ('placement', 'addition', 'transfer_in', 'transfer_out', 'death', 'cull', 'sale', 'adjust_in', 'adjust_out')),
  quantity integer not null check (quantity between 1 and 10000000),
  event_date date not null,
  log_id uuid,
  sale_id uuid,
  related_batch_id uuid,
  suspected_cause text not null check (char_length(suspected_cause) <= 200),
  notes text not null check (char_length(notes) <= 1000),
  reverses_id uuid,
  unique (farm_id, id),
  unique (reverses_id),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, log_id) references public.daily_flock_logs (farm_id, id),
  foreign key (farm_id, sale_id) references public.sales (farm_id, id),
  foreign key (farm_id, related_batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, reverses_id) references public.bird_movements (farm_id, id)
);
create index bird_movements_sync on public.bird_movements (farm_id, server_seq);

create table public.egg_production_logs (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  log_id uuid,
  log_date date not null,
  total integer not null check (total between 0 and 10000000),
  cracked integer not null check (cracked between 0 and 10000000),
  dirty integer not null check (dirty between 0 and 10000000),
  rejected integer not null check (rejected between 0 and 10000000),
  reverses_id uuid,
  unique (farm_id, id),
  unique (reverses_id),
  check (cracked + dirty + rejected <= total),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, log_id) references public.daily_flock_logs (farm_id, id),
  foreign key (farm_id, reverses_id) references public.egg_production_logs (farm_id, id)
);
create index egg_production_logs_sync on public.egg_production_logs (farm_id, server_seq);

create table public.inventory_items (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 120),
  category text not null check (category in ('feed', 'medicine', 'vaccine', 'packaging', 'fuel', 'general', 'produce')),
  base_unit text not null check (base_unit in ('kg', 'litre', 'piece', 'dose', 'egg')),
  pack_name text not null check (char_length(pack_name) <= 40),
  pack_size_milli bigint check (pack_size_milli > 0),
  reorder_level_milli bigint not null check (reorder_level_milli >= 0),
  active boolean not null,
  unique (farm_id, id)
);
create index inventory_items_sync on public.inventory_items (farm_id, server_seq);

create table public.expenses (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  expense_date date not null,
  category text not null check (category in ('chicks', 'feed', 'health', 'labour', 'utilities', 'transport', 'packaging', 'land', 'repairs', 'equipment', 'construction', 'other')),
  description text not null check (char_length(description) <= 300),
  supplier text not null check (char_length(supplier) <= 120),
  amount_tzs bigint not null check (amount_tzs between 0 and 1000000000000),
  batch_id uuid,
  treatment text not null check (treatment in ('operating', 'stock', 'capital', 'opening_stock')),
  reverses_id uuid,
  unique (farm_id, id),
  unique (reverses_id),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, reverses_id) references public.expenses (farm_id, id)
);
create index expenses_sync on public.expenses (farm_id, server_seq);

-- Quantities are thousandths of the item base unit.
create table public.inventory_movements (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  item_id uuid not null,
  kind text not null check (kind in ('opening', 'purchase', 'produce', 'return', 'adjust_in', 'issue', 'wastage', 'sale', 'expiry', 'adjust_out')),
  quantity_milli bigint not null check (quantity_milli between 1 and 10000000000),
  event_date date not null,
  entered_quantity text not null check (char_length(entered_quantity) <= 40),
  entered_unit text not null check (char_length(entered_unit) <= 40),
  batch_id uuid,
  log_id uuid,
  sale_id uuid,
  egg_log_id uuid,
  expense_id uuid,
  lot text not null check (char_length(lot) <= 80),
  expiry_date date,
  notes text not null check (char_length(notes) <= 1000),
  reverses_id uuid,
  unique (farm_id, id),
  unique (reverses_id),
  foreign key (farm_id, item_id) references public.inventory_items (farm_id, id),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, log_id) references public.daily_flock_logs (farm_id, id),
  foreign key (farm_id, sale_id) references public.sales (farm_id, id),
  foreign key (farm_id, egg_log_id) references public.egg_production_logs (farm_id, id),
  foreign key (farm_id, expense_id) references public.expenses (farm_id, id),
  foreign key (farm_id, reverses_id) references public.inventory_movements (farm_id, id)
);
create index inventory_movements_sync on public.inventory_movements (farm_id, server_seq);

create table public.sale_items (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  sale_id uuid not null,
  product text not null check (product in ('live_bird', 'dressed_bird', 'spent_hen', 'eggs', 'manure', 'other')),
  description text not null check (char_length(description) <= 200),
  batch_id uuid,
  item_id uuid,
  quantity_milli bigint not null check (quantity_milli between 1 and 10000000000),
  unit text not null check (char_length(unit) <= 40),
  eggs_per_unit integer check (eggs_per_unit > 0),
  birds integer not null check (birds between 0 and 10000000),
  unit_price_tzs bigint not null check (unit_price_tzs between 0 and 1000000000000),
  discount_tzs bigint not null check (discount_tzs between 0 and 1000000000000),
  line_total_tzs bigint not null check (line_total_tzs between 0 and 1000000000000),
  unique (farm_id, id),
  check (line_total_tzs = round(quantity_milli * unit_price_tzs / 1000.0) - discount_tzs),
  foreign key (farm_id, sale_id) references public.sales (farm_id, id),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, item_id) references public.inventory_items (farm_id, id)
);
create index sale_items_sync on public.sale_items (farm_id, server_seq);

create table public.payments (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  direction text not null check (direction in ('in', 'out')),
  sale_id uuid,
  expense_id uuid,
  amount_tzs bigint not null check (amount_tzs between 1 and 1000000000000),
  payment_date date not null,
  method text not null check (method in ('cash', 'mobile_money', 'bank', 'other')),
  reference text not null check (char_length(reference) <= 120),
  reverses_id uuid,
  unique (farm_id, id),
  unique (reverses_id),
  check ((direction = 'in' and sale_id is not null and expense_id is null) or (direction = 'out' and expense_id is not null and sale_id is null)),
  foreign key (farm_id, sale_id) references public.sales (farm_id, id),
  foreign key (farm_id, expense_id) references public.expenses (farm_id, id),
  foreign key (farm_id, reverses_id) references public.payments (farm_id, id)
);
create index payments_sync on public.payments (farm_id, server_seq);

create table public.budget_versions (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 120),
  start_date date not null,
  assumptions jsonb not null,
  active boolean not null,
  unique (farm_id, id)
);
create index budget_versions_sync on public.budget_versions (farm_id, server_seq);

create table public.budget_line_items (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  budget_id uuid not null,
  section text not null check (section in ('land', 'housing', 'equipment', 'health', 'operations', 'compliance')),
  label_key text,
  label text not null check (char_length(label) <= 200),
  production_group text check (production_group in ('chotara', 'kienyeji', 'broiler', 'layers')),
  cost_type text not null check (cost_type in ('capital', 'pre_operating', 'livestock', 'monthly')),
  quantity_milli bigint not null check (quantity_milli >= 0),
  unit text not null check (char_length(unit) <= 40),
  unit_price_tzs bigint not null check (unit_price_tzs between 0 and 1000000000000),
  confidence text not null check (confidence in ('missing', 'illustrative', 'user_entered', 'verified_quote')),
  source text not null check (char_length(source) <= 300),
  quote_date date,
  notes text not null check (char_length(notes) <= 1000),
  sort integer not null,
  active boolean not null,
  unique (farm_id, id),
  check (confidence <> 'verified_quote' or (source <> '' and quote_date is not null)),
  foreign key (farm_id, budget_id) references public.budget_versions (farm_id, id)
);
create index budget_line_items_sync on public.budget_line_items (farm_id, server_seq);

-- Reasons and before/after values recorded by the app. server_audit_log below is the tamper-resistant copy.
create table public.audit_events (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  action text not null,
  table_name text not null,
  record_id uuid not null,
  reason text not null check (char_length(reason) <= 500),
  before jsonb,
  after jsonb,
  unique (farm_id, id)
);
create index audit_events_sync on public.audit_events (farm_id, server_seq);

create index bird_movements_batch on public.bird_movements (batch_id, event_date);
create index inventory_movements_item on public.inventory_movements (item_id, event_date);
create index sale_items_sale on public.sale_items (sale_id);
create index farm_memberships_user on public.farm_memberships (user_id) where active;

-- One row per operation the server has applied: this is what makes a retry harmless.
create table public.sync_operations (
  op_id uuid primary key, farm_id uuid not null, user_id uuid not null, applied_at timestamptz not null default now()
);

create table public.server_audit_log (
  id bigint generated always as identity primary key,
  farm_id uuid not null, table_name text not null, record_id uuid not null,
  actor uuid, at timestamptz not null default now(), action text not null, before jsonb, after jsonb
);
create index server_audit_log_farm on public.server_audit_log (farm_id, at);

-- ======== 0002_security.sql
-- Server-side rules: stamping, ledger integrity, audit, and row-level security.

-- ------------------------------------------------------------ who is calling

create function public.my_role(p_farm uuid) returns text
language sql stable security definer set search_path = '' as $$
  select role from public.farm_memberships where farm_id = p_farm and user_id = auth.uid() and active
$$;

-- Workers see only the houses assigned to them.
create function public.sees_house(p_farm uuid, p_house uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.farm_memberships
    where farm_id = p_farm and user_id = auth.uid() and active
      and (role in ('owner', 'manager', 'vet') or (role = 'worker' and p_house = any (house_ids))))
$$;
create function public.sees_batch(p_farm uuid, p_batch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.flock_batches b
    where b.farm_id = p_farm and b.id = p_batch and public.sees_house(p_farm, b.house_id))
$$;
create function public.is_stock_expense(p_farm uuid, p_expense uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.expenses where farm_id = p_farm and id = p_expense and treatment in ('stock', 'opening_stock'))
$$;

-- ------------------------------------------------------------ stamping

create function public.stamp_row() returns trigger language plpgsql set search_path = '' as $$
begin
  -- One writer per farm at a time, so server_seq commits in order and a
  -- device that pulls "everything after N" can never skip a late commit.
  perform pg_advisory_xact_lock(hashtextextended(new.farm_id::text, 0));
  new.server_seq := nextval('public.sync_seq');
  new.received_at := now();
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := least(new.created_at, now());
  else
    if new.id <> old.id or new.farm_id <> old.farm_id then raise exception 'immutable_identity'; end if;
    new.version := old.version + 1;
    -- Accepting an invitation is not an edit: it must not turn the owner's next
    -- change (such as removing that person) into a conflict.
    if tg_table_name = 'farm_memberships' and to_jsonb(old) ->> 'user_id' is null and to_jsonb(new) ->> 'user_id' is not null then
      new.version := old.version;
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := least(new.updated_at, now());
  return new;
end $$;

create function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.server_audit_log (farm_id, table_name, record_id, actor, action, before, after)
  values (new.farm_id, tg_table_name, new.id, auth.uid(), lower(tg_op),
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return null;
end $$;

-- ------------------------------------------------------------ ledger integrity

-- A reversal must mirror a real, not-yet-reversed row on every column named in the trigger arguments.
create function public.check_reversal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare original jsonb; mine jsonb := to_jsonb(new); col text;
begin
  if new.reverses_id is null then return new; end if;
  execute format('select to_jsonb(t) from public.%I t where farm_id = $1 and id = $2', tg_table_name)
    into original using new.farm_id, new.reverses_id;
  if original is null or original ->> 'reverses_id' is not null then raise exception 'invalid_reversal'; end if;
  foreach col in array tg_argv loop
    if original -> col is distinct from mine -> col then raise exception 'invalid_reversal'; end if;
  end loop;
  return new;
end $$;

-- The running bird balance may not go below zero on any date, including in the past.
create function public.check_bird_balance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from (
      select sum(sum(quantity * case when kind in ('placement', 'addition', 'transfer_in', 'adjust_in') then 1 else -1 end
                 * case when reverses_id is null then 1 else -1 end)) over (order by event_date) as balance
      from public.bird_movements where farm_id = new.farm_id and batch_id = new.batch_id group by event_date
    ) t where balance < 0
  ) then raise exception 'negative_birds'; end if;
  return null;
end $$;

-- A finalized sale can only be voided or have its delivery notes changed.
create function public.guard_sale() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'void' then raise exception 'sale_is_void'; end if;
  if (new.receipt_no, new.sale_date, new.charges_tzs, new.total_tzs) is distinct from
     (old.receipt_no, old.sale_date, old.charges_tzs, old.total_tzs) then raise exception 'sale_is_final'; end if;
  return new;
end $$;

-- Which account a membership belongs to is decided by claim_memberships(), never by a client.
create function public.guard_membership() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then new.user_id := null;
    else new.user_id := case when new.phone is distinct from old.phone and old.role <> 'owner' then null else old.user_id end;
    end if;
  end if;
  return new;
end $$;
create function public.keep_an_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and old.active and not exists (
    select 1 from public.farm_memberships where farm_id = new.farm_id and role = 'owner' and active and user_id is not null
  ) then raise exception 'last_owner'; end if;
  return null;
end $$;

create function public.add_first_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    insert into public.farm_memberships (id, farm_id, created_at, updated_at, created_by, updated_by, user_id, phone, display_name, role, active)
    values (gen_random_uuid(), new.id, now(), now(), auth.uid(), auth.uid(), auth.uid(),
            '+' || nullif(ltrim(auth.jwt() ->> 'phone', '+'), ''), 'Owner', 'owner', true);
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events'] loop
    -- Named so that it fires after the guard triggers.
    execute format('create trigger z_stamp before insert or update on public.%I for each row execute function public.stamp_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
  end loop;
  foreach t in array array['farms','farm_memberships','houses','flock_batches','inventory_items','buyers','sales','budget_versions','budget_line_items'] loop
    execute format('grant update on public.%I to authenticated', t);
    execute format('create trigger audit after update on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;
create trigger audit_insert after insert on public.farm_memberships for each row execute function public.audit_row();
create trigger a_guard before insert or update on public.farm_memberships for each row execute function public.guard_membership();
create trigger keep_owner after update on public.farm_memberships for each row execute function public.keep_an_owner();
create trigger a_guard before update on public.sales for each row execute function public.guard_sale();
create trigger first_owner after insert on public.farms for each row execute function public.add_first_owner();
create trigger balance after insert on public.bird_movements for each row execute function public.check_bird_balance();
create trigger a_reversal before insert on public.bird_movements for each row execute function public.check_reversal('batch_id', 'kind', 'quantity', 'event_date');
create trigger a_reversal before insert on public.egg_production_logs for each row execute function public.check_reversal('batch_id', 'log_date', 'total', 'cracked', 'dirty', 'rejected');
create trigger a_reversal before insert on public.inventory_movements for each row execute function public.check_reversal('item_id', 'kind', 'quantity_milli', 'event_date', 'batch_id', 'expense_id');
create trigger a_reversal before insert on public.expenses for each row execute function public.check_reversal('amount_tzs', 'category', 'treatment', 'batch_id', 'expense_date');
create trigger a_reversal before insert on public.payments for each row execute function public.check_reversal('amount_tzs', 'direction', 'sale_id', 'expense_id');

-- ------------------------------------------------------------ row-level security
-- owner: everything. manager: operations, stock and sales, but no expenses,
-- budgets or audit. worker: assigned houses only. vet: read flock records.
-- buyer and sysadmin: no farm records.

create policy read on public.farms for select using (public.my_role(id) in ('owner', 'manager', 'worker', 'vet'));
create policy add on public.farms for insert with check (auth.uid() is not null and created_by = auth.uid());
create policy edit on public.farms for update using (public.my_role(id) = 'owner') with check (public.my_role(id) = 'owner');

create policy read on public.farm_memberships for select using (user_id = auth.uid() or public.my_role(farm_id) = 'owner');
create policy add on public.farm_memberships for insert with check (public.my_role(farm_id) = 'owner');
create policy edit on public.farm_memberships for update using (public.my_role(farm_id) = 'owner') with check (public.my_role(farm_id) = 'owner');

create policy read on public.houses for select using (public.sees_house(farm_id, id));
create policy add on public.houses for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.houses for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));

create policy read on public.flock_batches for select using (public.sees_house(farm_id, house_id));
create policy add on public.flock_batches for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.flock_batches for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));

create policy read on public.daily_flock_logs for select using (public.sees_batch(farm_id, batch_id));
create policy add on public.daily_flock_logs for insert with check (public.my_role(farm_id) in ('owner', 'manager', 'worker') and public.sees_batch(farm_id, batch_id));

create policy read on public.bird_movements for select using (public.sees_batch(farm_id, batch_id));
create policy add on public.bird_movements for insert with check (
  public.my_role(farm_id) in ('owner', 'manager')
  or (public.my_role(farm_id) = 'worker' and kind in ('death', 'cull') and reverses_id is null and public.sees_batch(farm_id, batch_id)));

create policy read on public.egg_production_logs for select using (public.sees_batch(farm_id, batch_id));
create policy add on public.egg_production_logs for insert with check (
  public.my_role(farm_id) in ('owner', 'manager')
  or (public.my_role(farm_id) = 'worker' and reverses_id is null and public.sees_batch(farm_id, batch_id)));

create policy read on public.inventory_items for select using (public.my_role(farm_id) in ('owner', 'manager', 'worker'));
create policy add on public.inventory_items for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.inventory_items for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));

create policy read on public.inventory_movements for select using (
  public.my_role(farm_id) in ('owner', 'manager') or (public.my_role(farm_id) = 'worker' and public.sees_batch(farm_id, batch_id)));
create policy add on public.inventory_movements for insert with check (
  public.my_role(farm_id) in ('owner', 'manager')
  or (public.my_role(farm_id) = 'worker' and kind in ('issue', 'produce') and reverses_id is null
      and expense_id is null and sale_id is null and public.sees_batch(farm_id, batch_id)));

do $$
declare t text;
begin
  foreach t in array array['buyers', 'sales', 'sale_items'] loop
    execute format('create policy read on public.%I for select using (public.my_role(farm_id) in (''owner'', ''manager''))', t);
    execute format('create policy add on public.%I for insert with check (public.my_role(farm_id) in (''owner'', ''manager''))', t);
  end loop;
  foreach t in array array['buyers', 'sales'] loop
    execute format('create policy edit on public.%I for update using (public.my_role(farm_id) in (''owner'', ''manager'')) with check (public.my_role(farm_id) in (''owner'', ''manager''))', t);
  end loop;
  foreach t in array array['budget_versions', 'budget_line_items'] loop
    execute format('create policy read on public.%I for select using (public.my_role(farm_id) = ''owner'')', t);
    execute format('create policy add on public.%I for insert with check (public.my_role(farm_id) = ''owner'')', t);
    execute format('create policy edit on public.%I for update using (public.my_role(farm_id) = ''owner'') with check (public.my_role(farm_id) = ''owner'')', t);
  end loop;
end $$;

-- Managers handle stock purchases, so they see those expense rows and no others.
create policy read on public.expenses for select using (
  public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and treatment in ('stock', 'opening_stock')));
create policy add on public.expenses for insert with check (
  public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and treatment in ('stock', 'opening_stock')));
create policy read on public.payments for select using (
  public.my_role(farm_id) = 'owner'
  or (public.my_role(farm_id) = 'manager' and (direction = 'in' or public.is_stock_expense(farm_id, expense_id))));
create policy add on public.payments for insert with check (
  public.my_role(farm_id) = 'owner'
  or (public.my_role(farm_id) = 'manager' and (direction = 'in' or public.is_stock_expense(farm_id, expense_id))));

create policy read on public.audit_events for select using (public.my_role(farm_id) = 'owner');
create policy add on public.audit_events for insert with check (public.my_role(farm_id) in ('owner', 'manager', 'worker'));

alter table public.sync_operations enable row level security;
revoke all on public.sync_operations from anon, authenticated;
grant select, insert on public.sync_operations to authenticated;
create policy own on public.sync_operations for select using (user_id = auth.uid());
create policy add on public.sync_operations for insert with check (user_id = auth.uid());

alter table public.server_audit_log enable row level security;
revoke all on public.server_audit_log from anon, authenticated;
grant select on public.server_audit_log to authenticated;
create policy read on public.server_audit_log for select using (public.my_role(farm_id) = 'owner');

revoke all on sequence public.sync_seq from anon, authenticated;
grant usage on sequence public.sync_seq to authenticated;

-- ======== 0003_sync.sql
-- Sync functions called by the app. push_ops and pull_changes run as the
-- caller (security invoker), so row-level security decides what they may do.

create function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events'])
$$;

/*
  Applies a list of operations for one farm. An operation is
    { "id": uuid, "mutations": [ { "table", "type": "insert"|"update", "record", "base_version" } ] }
  and is applied completely or not at all. Result per operation:
    applied   | already applied before: "duplicate"
    conflict  | someone else changed the record since base_version; "server" holds their copy
    rejected  | a rule or permission refused it; "error" says which
*/
create function public.push_ops(p_farm_id uuid, p_ops jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  op jsonb; m jsonb; tbl text; rec jsonb; current_row jsonb; cols text; n integer;
  results jsonb := '[]'; status text; err text; server jsonb; records jsonb; sale record;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  if jsonb_array_length(p_ops) > 100 then raise exception 'too_many_operations'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_farm_id::text, 0));

  for op in select value from jsonb_array_elements(p_ops) loop
    status := 'applied'; err := null; server := null; records := '[]';
    if exists (select 1 from public.sync_operations where op_id = (op ->> 'id')::uuid and farm_id = p_farm_id) then
      status := 'duplicate';
    else
      begin
        insert into public.sync_operations (op_id, farm_id, user_id) values ((op ->> 'id')::uuid, p_farm_id, auth.uid());
        for m in select value from jsonb_array_elements(op -> 'mutations') loop
          tbl := m ->> 'table'; rec := m -> 'record';
          if not public.is_synced_table(tbl) then raise exception 'unknown_table'; end if;
          if (rec ->> 'farm_id')::uuid is distinct from p_farm_id then raise exception 'wrong_farm'; end if;
          if m ->> 'type' = 'insert' then
            execute format('insert into public.%1$I select * from jsonb_populate_record(null::public.%1$I, $1)', tbl) using rec;
          else
            execute format('select to_jsonb(t) from public.%I t where id = $1', tbl) into current_row using (rec ->> 'id')::uuid;
            if current_row is null then raise exception 'not_found_or_forbidden'; end if;
            if (current_row ->> 'version')::integer <> (m ->> 'base_version')::integer then
              server := jsonb_build_object('table', tbl, 'record', current_row);
              raise exception 'conflict' using errcode = 'KP001';
            end if;
            select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_catalog.pg_attribute
              where attrelid = format('public.%I', tbl)::regclass and attnum > 0 and not attisdropped;
            execute format('update public.%1$I t set (%2$s) = (select %2$s from jsonb_populate_record(t, $1)) where t.id = $2', tbl, cols)
              using rec, (rec ->> 'id')::uuid;
            get diagnostics n = row_count;
            if n = 0 then raise exception 'not_found_or_forbidden'; end if;
          end if;
        end loop;
        -- The stored total must equal the lines that arrived with it.
        for sale in select (x.value -> 'record' ->> 'id')::uuid as id from jsonb_array_elements(op -> 'mutations') x
                    where x.value ->> 'table' = 'sales' and x.value ->> 'type' = 'insert' loop
          if exists (select 1 from public.sales s where s.id = sale.id and s.total_tzs <> s.charges_tzs +
               coalesce((select sum(line_total_tzs) from public.sale_items i where i.sale_id = s.id), 0))
          then raise exception 'sale_total_mismatch'; end if;
        end loop;
      exception
        when sqlstate 'KP001' then status := 'conflict';
        when transaction_rollback then raise;  -- transient: let the whole call be retried
        when others then status := 'rejected'; err := case when sqlstate = '42501' then 'forbidden' else sqlerrm end;
      end;
    end if;

    if status in ('applied', 'duplicate') then
      for m in select value from jsonb_array_elements(op -> 'mutations') loop
        execute format('select to_jsonb(t) from public.%I t where id = $1', m ->> 'table') into current_row using (m -> 'record' ->> 'id')::uuid;
        if current_row is not null then
          records := records || jsonb_build_array(jsonb_build_object('table', m ->> 'table', 'record', current_row));
        end if;
      end loop;
    end if;
    results := results || jsonb_build_array(jsonb_build_object('op_id', op ->> 'id', 'status', status, 'error', err, 'server', server, 'records', records));
  end loop;
  return results;
end $$;

-- Everything the caller may see in a farm that changed after p_since, oldest first.
create function public.pull_changes(p_farm_id uuid, p_since bigint, p_limit integer default 500) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare query text; page jsonb; n integer; lim integer := least(greatest(p_limit, 1), 1000);
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  select string_agg(format('(select %1$L::text as tbl, server_seq, to_jsonb(t) as rec from public.%1$I t where farm_id = $1 and server_seq > $2 order by server_seq limit $3)', relname), ' union all ')
    into query from pg_catalog.pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and public.is_synced_table(relname);
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

create function public.my_farms() returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('farm_id', farm_id, 'role', role, 'house_ids', house_ids)), '[]')
  from public.farm_memberships where user_id = auth.uid() and active
$$;

-- Links invitations addressed to the caller's verified phone number to their account.
create function public.claim_memberships() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; my_phone text := '+' || nullif(ltrim(auth.jwt() ->> 'phone', '+'), '');
begin
  if auth.uid() is null or my_phone is null then return 0; end if;
  update public.farm_memberships m set user_id = auth.uid(), updated_at = now()
    where m.phone = my_phone and m.user_id is null and m.active
      and not exists (select 1 from public.farm_memberships x where x.farm_id = m.farm_id and x.user_id = auth.uid());
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- ======== 0004_health.sql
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

-- ======== 0005_growth.sql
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

-- ======== 0006_purchasing.sql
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

-- ======== 0007_tasks_documents.sql
-- Deposits on orders, tasks, documents and photos. Safe to apply before phones have updated.

-- ------------------------------------------------------------ deposits
-- Money paid to a supplier before delivery (out), or returned by the supplier
-- (in), belongs to the order. The app sets it against that order's deliveries.
alter table public.payments add column order_id uuid,
  add foreign key (farm_id, order_id) references public.purchase_orders (farm_id, id);
alter table public.payments drop constraint payments_check;
alter table public.payments add constraint payments_check check (
  num_nonnulls(sale_id, expense_id, order_id) = 1 and (sale_id is null or direction = 'in') and (expense_id is null or direction = 'out'));
drop trigger a_reversal on public.payments;
create trigger a_reversal before insert on public.payments for each row execute function public.check_reversal('amount_tzs', 'direction', 'sale_id', 'expense_id', 'order_id');

create function public.is_stock_order(p_farm uuid, p_order uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.purchase_orders where farm_id = p_farm and id = p_order and kind = 'stock')
$$;
create function public.check_deposit() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.order_id is not null and exists (select 1 from public.purchase_orders where farm_id = new.farm_id and id = new.order_id and status = 'draft')
  then raise exception 'order_is_draft'; end if;
  return new;
end $$;
create trigger b_deposit before insert on public.payments for each row execute function public.check_deposit();
drop policy read on public.payments;
drop policy add on public.payments;
create policy read on public.payments for select using (
  public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and
    (sale_id is not null or public.is_stock_expense(farm_id, expense_id) or public.is_stock_order(farm_id, order_id))));
create policy add on public.payments for insert with check (
  public.my_role(farm_id) = 'owner' or (public.my_role(farm_id) = 'manager' and
    (sale_id is not null or public.is_stock_expense(farm_id, expense_id) or public.is_stock_order(farm_id, order_id))));

-- ------------------------------------------------------------ tasks
create table public.tasks (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  title text not null check (char_length(title) between 1 and 120),
  notes text not null check (char_length(notes) <= 1000),
  due_date date,
  repeat_days integer check (repeat_days between 1 and 365),
  house_id uuid,
  assigned_to uuid,
  urgent boolean not null,
  status text not null check (status in ('active', 'cancelled')),
  cancel_reason text not null check (char_length(cancel_reason) <= 500),
  unique (farm_id, id),
  check (repeat_days is null or due_date is not null),
  check (status = 'active' or cancel_reason <> ''),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  foreign key (farm_id, assigned_to) references public.farm_memberships (farm_id, id)
);
create index tasks_sync on public.tasks (farm_id, server_seq);
-- Each completion is its own row, so two people finishing the same task offline never conflict.
create table public.task_events (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  task_id uuid not null,
  event_date date not null,
  note text not null check (char_length(note) <= 500),
  reverses_id uuid,
  unique (farm_id, id),
  unique (reverses_id),
  foreign key (farm_id, task_id) references public.tasks (farm_id, id),
  foreign key (farm_id, reverses_id) references public.task_events (farm_id, id)
);
create index task_events_sync on public.task_events (farm_id, server_seq);
create index task_events_task on public.task_events (farm_id, task_id);
create trigger a_reversal before insert on public.task_events for each row execute function public.check_reversal('task_id', 'event_date');

-- A phone is not told when it may no longer see a row. So a task never moves to
-- someone else: it is cancelled, which the first person sees, and made again.
create function public.guard_task() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'cancelled' or (new.house_id, new.assigned_to) is distinct from (old.house_id, old.assigned_to) then raise exception 'task_is_final'; end if;
  return new;
end $$;
create trigger a_guard before update on public.tasks for each row execute function public.guard_task();
create function public.my_membership(p_farm uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.farm_memberships where farm_id = p_farm and user_id = auth.uid() and active
$$;

-- ------------------------------------------------------------ documents
create table public.documents (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  title text not null check (char_length(title) between 1 and 120),
  kind text not null check (kind in ('photo', 'receipt', 'permit', 'certificate', 'label', 'contract', 'other')),
  doc_date date not null,
  expiry_date date,
  notes text not null check (char_length(notes) <= 1000),
  linked_table text check (linked_table in ('flock_batches', 'health_events', 'treatment_records', 'expenses', 'purchase_orders', 'suppliers', 'sales', 'tasks')),
  linked_id uuid,
  mime text not null check (mime in ('image/jpeg', 'application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  status text not null check (status in ('active', 'void')),
  void_reason text not null check (char_length(void_reason) <= 500),
  unique (farm_id, id),
  check ((linked_table is null) = (linked_id is null)),
  check (status = 'active' or void_reason <> '')
);
create index documents_sync on public.documents (farm_id, server_seq);
create function public.guard_document() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'void' or (new.linked_table, new.linked_id, new.mime, new.size_bytes) is distinct from (old.linked_table, old.linked_id, old.mime, old.size_bytes)
  then raise exception 'document_is_final'; end if;
  return new;
end $$;
create trigger a_guard before update on public.documents for each row execute function public.guard_document();

-- Runs as the caller, so the row rules of the linked record decide: whoever may
-- see a sale, flock or task may see what is attached to it, and nobody else.
create function public.sees_record(p_farm uuid, p_table text, p_id uuid) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
begin
  case p_table
    when 'flock_batches' then return exists (select 1 from public.flock_batches where farm_id = p_farm and id = p_id);
    when 'health_events' then return exists (select 1 from public.health_events where farm_id = p_farm and id = p_id);
    when 'treatment_records' then return exists (select 1 from public.treatment_records where farm_id = p_farm and id = p_id);
    when 'expenses' then return exists (select 1 from public.expenses where farm_id = p_farm and id = p_id);
    when 'purchase_orders' then return exists (select 1 from public.purchase_orders where farm_id = p_farm and id = p_id);
    when 'suppliers' then return exists (select 1 from public.suppliers where farm_id = p_farm and id = p_id);
    when 'sales' then return exists (select 1 from public.sales where farm_id = p_farm and id = p_id);
    when 'tasks' then return exists (select 1 from public.tasks where farm_id = p_farm and id = p_id);
    else return p_table is null and public.my_role(p_farm) in ('owner', 'manager');
  end case;
end $$;

do $$
declare t text;
begin
  foreach t in array array['tasks', 'task_events', 'documents'] loop
    execute format('create trigger z_stamp before insert or update on public.%I for each row execute function public.stamp_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
  end loop;
  foreach t in array array['tasks', 'documents'] loop
    execute format('grant update on public.%I to authenticated', t);
    execute format('create trigger audit after update on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;
create policy read on public.tasks for select using (
  public.my_role(farm_id) in ('owner', 'manager')
  or (public.my_role(farm_id) in ('worker', 'vet') and assigned_to = public.my_membership(farm_id))
  or (public.my_role(farm_id) = 'worker' and assigned_to is null and house_id is not null and public.sees_house(farm_id, house_id)));
create policy add on public.tasks for insert with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy edit on public.tasks for update using (public.my_role(farm_id) in ('owner', 'manager')) with check (public.my_role(farm_id) in ('owner', 'manager'));
create policy read on public.task_events for select using (exists (select 1 from public.tasks t where t.farm_id = task_events.farm_id and t.id = task_id));
create policy add on public.task_events for insert with check (
  exists (select 1 from public.tasks t where t.farm_id = task_events.farm_id and t.id = task_id)
  and (reverses_id is null or public.my_role(farm_id) in ('owner', 'manager')));
create policy read on public.documents for select using (public.sees_record(farm_id, linked_table, linked_id));
create policy add on public.documents for insert with check (public.sees_record(farm_id, linked_table, linked_id));
create policy edit on public.documents for update
  using (public.sees_record(farm_id, linked_table, linked_id) and (public.my_role(farm_id) in ('owner', 'manager') or created_by = auth.uid()))
  with check (public.sees_record(farm_id, linked_table, linked_id) and (public.my_role(farm_id) in ('owner', 'manager') or created_by = auth.uid()));

-- ------------------------------------------------------------ the files
-- Private bucket. A file is named <farm>/<document> and follows its document row.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('farm-files', 'farm-files', false, 5242880, array['image/jpeg', 'application/pdf']);
create function public.file_document(p_name text) returns uuid language sql immutable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f-]{36}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then split_part(p_name, '/', 2)::uuid end
$$;
create policy farm_files_read on storage.objects for select to authenticated using (
  bucket_id = 'farm-files' and exists (select 1 from public.documents d where d.id = public.file_document(name) and d.farm_id::text = split_part(name, '/', 1)));
create policy farm_files_add on storage.objects for insert to authenticated with check (
  bucket_id = 'farm-files' and exists (select 1 from public.documents d where d.id = public.file_document(name) and d.farm_id::text = split_part(name, '/', 1)
    and d.created_by = auth.uid() and d.status = 'active'));
-- Removing a document removes its file for good.
create policy farm_files_remove on storage.objects for delete to authenticated using (
  bucket_id = 'farm-files' and exists (select 1 from public.documents d where d.id = public.file_document(name) and d.farm_id::text = split_part(name, '/', 1)
    and d.status = 'void' and (d.created_by = auth.uid() or public.my_role(d.farm_id) in ('owner', 'manager'))));

create or replace function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events',
    'treatment_records','health_events','vaccination_events','weight_samples','breed_profiles','suppliers','purchase_orders','tasks','task_events','documents'])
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
      and (p_schema >= 5 or relname not in ('tasks', 'task_events', 'documents'));
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- ======== 0008_egg_weights.sql
-- Egg weight samples. Safe to apply before phones have updated.
create table public.egg_weight_samples (
  id uuid primary key,
  farm_id uuid not null references public.farms (id),
  created_at timestamptz not null, updated_at timestamptz not null,
  created_by uuid not null, updated_by uuid not null,
  version integer not null, server_seq bigint not null, received_at timestamptz not null,
  batch_id uuid not null,
  sample_date date not null,
  eggs integer not null check (eggs between 1 and 100000),
  total_g bigint not null,
  scale text not null check (char_length(scale) <= 120),
  notes text not null check (char_length(notes) <= 1000),
  reverses_id uuid unique,
  unique (farm_id, id),
  check (total_g between eggs::bigint * 20 and eggs::bigint * 120),
  foreign key (farm_id, batch_id) references public.flock_batches (farm_id, id),
  foreign key (farm_id, reverses_id) references public.egg_weight_samples (farm_id, id)
);
create index egg_weight_samples_sync on public.egg_weight_samples (farm_id, server_seq);
create trigger a_reversal before insert on public.egg_weight_samples for each row execute function public.check_reversal('batch_id', 'sample_date', 'eggs', 'total_g');
create trigger z_stamp before insert or update on public.egg_weight_samples for each row execute function public.stamp_row();
alter table public.egg_weight_samples enable row level security;
revoke all on public.egg_weight_samples from anon, authenticated;
grant select, insert on public.egg_weight_samples to authenticated;
create policy read on public.egg_weight_samples for select using (public.sees_batch(farm_id, batch_id));
create policy add on public.egg_weight_samples for insert with check (
  public.my_role(farm_id) in ('owner', 'manager')
  or (public.my_role(farm_id) = 'worker' and reverses_id is null and public.sees_batch(farm_id, batch_id)));

create or replace function public.is_synced_table(p_table text) returns boolean language sql immutable set search_path = '' as $$
  select p_table = any (array['farms','farm_memberships','houses','flock_batches','daily_flock_logs','bird_movements','egg_production_logs',
    'inventory_items','inventory_movements','buyers','sales','sale_items','expenses','payments','budget_versions','budget_line_items','audit_events',
    'treatment_records','health_events','vaccination_events','weight_samples','breed_profiles','suppliers','purchase_orders','tasks','task_events','documents','egg_weight_samples'])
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
      and (p_schema >= 6 or relname <> 'egg_weight_samples');
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', tbl, ''record'', rec) order by server_seq), ''[]''), count(*)
    from (select * from (%s) u order by server_seq limit $3) p', query) into page, n using p_farm_id, p_since, lim;
  return jsonb_build_object('changes', page, 'more', n = lim,
    'cursor', coalesce((page -> -1 -> 'record' ->> 'server_seq')::bigint, p_since));
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- ======== 0009_site_layout.sql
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

-- ======== 0010_market_weather.sql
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

commit;
