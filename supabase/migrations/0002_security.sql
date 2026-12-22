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
