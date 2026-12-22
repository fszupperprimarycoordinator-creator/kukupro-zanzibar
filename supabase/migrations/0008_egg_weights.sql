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
