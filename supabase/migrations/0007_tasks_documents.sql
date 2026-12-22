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
