-- E02 isolated proposed SQL. Not a migration. Execute only against a temporary local database.
-- Tenant-scoped paginated reconciliation with administrator authorization and a fixed snapshot.

create schema if not exists e02_proposed;

create table e02_proposed.administrator (
  actor_id uuid not null,
  tenant_id uuid not null,
  active boolean not null default true,
  primary key (actor_id, tenant_id)
);

create table e02_proposed.reconciliation_ledger (
  tenant_id uuid not null,
  entry_id uuid primary key,
  created_at timestamptz not null,
  payment_ref text,
  amount_minor bigint not null,
  currency text not null,
  status text not null,
  refunds jsonb not null default '[]'
);

create index reconciliation_ledger_page_idx
  on e02_proposed.reconciliation_ledger (tenant_id, created_at desc, entry_id desc);

create table e02_proposed.reconciliation_snapshot (
  snapshot_id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  tenant_id uuid not null,
  snapshot_at timestamptz not null,
  created_at timestamptz not null default now()
);

create function e02_proposed.reconciliation_page(
  p_actor_id uuid,
  p_tenant_id uuid,
  p_snapshot_id uuid,
  p_cursor text,
  p_limit integer
) returns jsonb language plpgsql as $$
declare
  v_snapshot e02_proposed.reconciliation_snapshot;
  v_snapshot_at timestamptz;
  v_cursor_at timestamptz;
  v_cursor_id uuid;
  v_rows jsonb;
  v_next text;
  v_complete boolean;
begin
  if p_limit < 1 or p_limit > 200 then raise exception 'invalid_limit'; end if;
  if not exists(select 1 from e02_proposed.administrator
    where actor_id=p_actor_id and tenant_id=p_tenant_id and active) then
    raise exception 'administrator_not_authorized';
  end if;

  if p_snapshot_id is null then
    v_snapshot_at := clock_timestamp();
    insert into e02_proposed.reconciliation_snapshot(actor_id,tenant_id,snapshot_at)
    values(p_actor_id,p_tenant_id,v_snapshot_at) returning * into v_snapshot;
  else
    select * into v_snapshot from e02_proposed.reconciliation_snapshot
      where snapshot_id=p_snapshot_id and actor_id=p_actor_id and tenant_id=p_tenant_id;
    if v_snapshot.snapshot_id is null then raise exception 'snapshot_not_authorized'; end if;
    v_snapshot_at := v_snapshot.snapshot_at;
  end if;

  if p_cursor is null or p_cursor = '' then
    v_cursor_at := null;
    v_cursor_id := null;
  else
    begin
      v_cursor_at := split_part(p_cursor,'|',1)::timestamptz;
      v_cursor_id := split_part(p_cursor,'|',2)::uuid;
    exception when others then
      raise exception 'invalid_cursor';
    end;
  end if;

  select jsonb_agg(jsonb_build_object(
    'paymentRef',x.payment_ref,
    'amountMinor',x.amount_minor,
    'currency',x.currency,
    'status',x.status,
    'refunds',x.refunds
  ) order by x.created_at desc, x.entry_id desc)
  into v_rows
  from (
    select *
    from e02_proposed.reconciliation_ledger
    where tenant_id=p_tenant_id
      and created_at <= v_snapshot_at
      and (v_cursor_at is null or (created_at,entry_id) < (v_cursor_at,v_cursor_id))
    order by created_at desc, entry_id desc
    limit p_limit + 1
  ) x;

  v_rows := coalesce(v_rows,'[]'::jsonb);
  v_complete := jsonb_array_length(v_rows) <= p_limit;
  if not v_complete then
    v_rows := v_rows - (p_limit);
    select created_at::text || '|' || entry_id::text into v_next
    from e02_proposed.reconciliation_ledger
    where tenant_id=p_tenant_id and created_at <= v_snapshot_at
      and (v_cursor_at is null or (created_at,entry_id) < (v_cursor_at,v_cursor_id))
    order by created_at desc, entry_id desc
    offset p_limit - 1 limit 1;
  else
    v_next := null;
  end if;

  return jsonb_build_object(
    'snapshotId',v_snapshot.snapshot_id,
    'snapshotAt',v_snapshot_at,
    'payments',v_rows,
    'nextCursor',v_next,
    'complete',v_complete
  );
end $$;
