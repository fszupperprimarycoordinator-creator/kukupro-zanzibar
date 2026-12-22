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
