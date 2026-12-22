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
