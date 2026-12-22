-- CampaignOS P1: Server-backed Fund Ledger (Budgets, Manual Contributions/Expenditure,
-- Approval, Reconciliation, Voiding & Immutable Audit Trail)
-- Migration timestamp strictly above reserved Engine ceiling 20261222150000.
-- Safe & additive: creates new voiceup_fund_* tables and RPCs only; never modifies
-- existing customer data, payment gateways, KYC gates, or Engine tables.

begin;

create table if not exists public.voiceup_fund_budgets (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null check (char_length(btrim(campaign_id)) between 1 and 160),
  category text not null check (char_length(btrim(category)) between 1 and 120),
  planned_paise bigint not null check (planned_paise >= 0 and planned_paise <= 9999999999999),
  notes text not null default '' check (char_length(notes) <= 1000),
  idempotency_key text not null check (char_length(btrim(idempotency_key)) between 8 and 160),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  archived_at timestamptz,
  unique (workspace_id, idempotency_key)
);

create index if not exists idx_voiceup_fund_budgets_scope
  on public.voiceup_fund_budgets (workspace_id, campaign_id, created_at desc)
  where archived_at is null;

create table if not exists public.voiceup_fund_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null check (char_length(btrim(campaign_id)) between 1 and 160),
  kind text not null check (kind in ('contribution', 'expenditure')),
  category text not null default 'General' check (char_length(btrim(category)) between 1 and 120),
  label text not null check (char_length(btrim(label)) between 1 and 240),
  party_name text not null default '' check (char_length(party_name) <= 180),
  amount_paise bigint not null check (amount_paise > 0 and amount_paise <= 9999999999999),
  mode text not null check (mode in ('bank', 'upi', 'cash', 'in_kind', 'grant')),
  reference text not null default '' check (char_length(reference) <= 120),
  evidence_note text not null default '' check (char_length(evidence_note) <= 500),
  entry_date date not null default current_date,
  status text not null default 'recorded' check (status in ('recorded', 'approved', 'reconciled', 'voided')),
  settlement_state text not null default 'manual_unverified' check (settlement_state in ('manual_unverified', 'manually_reconciled')),
  idempotency_key text not null check (char_length(btrim(idempotency_key)) between 8 and 160),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  reconciled_by uuid references auth.users(id) on delete set null,
  reconciled_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  voided_at timestamptz,
  void_reason text not null default '' check (char_length(void_reason) <= 500),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, idempotency_key)
);

create index if not exists idx_voiceup_fund_entries_scope
  on public.voiceup_fund_entries (workspace_id, campaign_id, entry_date desc, created_at desc);

create table if not exists public.voiceup_fund_audit_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  entity_type text not null check (entity_type in ('budget', 'entry')),
  entity_id uuid not null,
  action text not null check (char_length(btrim(action)) between 1 and 80),
  actor_user_id uuid references auth.users(id) on delete set null,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists idx_voiceup_fund_audit_scope
  on public.voiceup_fund_audit_events (workspace_id, campaign_id, created_at desc);

alter table public.voiceup_fund_budgets enable row level security;
alter table public.voiceup_fund_entries enable row level security;
alter table public.voiceup_fund_audit_events enable row level security;

revoke all on public.voiceup_fund_budgets from public, anon, authenticated;
revoke all on public.voiceup_fund_entries from public, anon, authenticated;
revoke all on public.voiceup_fund_audit_events from public, anon, authenticated;

-- Strict tenant & role authorization (reuses voiceup_has_active_resource_assignment)
create or replace function public.voiceup_can_manage_fund(
  p_workspace_id text,
  p_campaign_id text
)
returns boolean
language sql
security definer
set search_path = pg_catalog, public
stable
as $$
  select auth.uid() is not null
    and nullif(btrim(coalesce(p_workspace_id, '')), '') is not null
    and (
      exists (
        select 1
        from public.voiceup_workspace_members m
        where m.workspace_id = p_workspace_id
          and m.user_id = auth.uid()
          and m.active = true
          and m.role in ('platform_owner', 'workspace_admin')
      )
      or (
        nullif(btrim(coalesce(p_campaign_id, '')), '') is not null
        and public.voiceup_has_active_resource_assignment(
          p_workspace_id, 'voiceup', 'campaign', p_campaign_id
        )
        and exists (
          select 1
          from public.workspace_resource_members r
          where r.workspace_id = p_workspace_id
            and r.application_key = 'voiceup'
            and r.resource_type = 'campaign'
            and r.resource_id = p_campaign_id
            and r.user_id = auth.uid()
            and r.active = true
            and r.revoked_at is null
            and (r.cp2_expires_at is null or r.cp2_expires_at > clock_timestamp())
            and r.role in ('campaign_admin', 'workspace_admin', 'platform_owner')
        )
      )
    );
$$;

revoke all on function public.voiceup_can_manage_fund(text, text) from public, anon;
grant execute on function public.voiceup_can_manage_fund(text, text) to authenticated;

create or replace function public.voiceup_fund_get_state(
  p_workspace_id text,
  p_campaign_id text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_budgets jsonb;
  v_entries jsonb;
  v_audit jsonb;
  v_total_budget bigint;
  v_total_contrib bigint;
  v_total_expend bigint;
  v_reconciled_count bigint;
  v_approved_count bigint;
  v_active_count bigint;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'fund_access_denied';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id,
    'category', b.category,
    'plannedPaise', b.planned_paise,
    'notes', b.notes,
    'revision', b.revision,
    'updatedAt', b.updated_at
  ) order by b.created_at desc, b.id desc), '[]'::jsonb),
  coalesce(sum(b.planned_paise), 0)
  into v_budgets, v_total_budget
  from public.voiceup_fund_budgets b
  where b.workspace_id = p_workspace_id
    and b.campaign_id = v_scope
    and b.archived_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'kind', e.kind,
    'category', e.category,
    'label', e.label,
    'partyName', e.party_name,
    'amountPaise', e.amount_paise,
    'mode', e.mode,
    'reference', e.reference,
    'evidenceNote', e.evidence_note,
    'date', e.entry_date,
    'status', e.status,
    'settlementState', e.settlement_state,
    'revision', e.revision,
    'approvedAt', e.approved_at,
    'reconciledAt', e.reconciled_at,
    'voidedAt', e.voided_at,
    'voidReason', e.void_reason,
    'createdAt', e.created_at
  ) order by e.entry_date desc, e.created_at desc, e.id desc), '[]'::jsonb),
  coalesce(sum(case when e.status <> 'voided' and e.kind = 'contribution' then e.amount_paise else 0 end), 0),
  coalesce(sum(case when e.status <> 'voided' and e.kind = 'expenditure' then e.amount_paise else 0 end), 0),
  count(*) filter (where e.status = 'reconciled'),
  count(*) filter (where e.status in ('approved', 'reconciled')),
  count(*) filter (where e.status <> 'voided')
  into v_entries, v_total_contrib, v_total_expend, v_reconciled_count, v_approved_count, v_active_count
  from public.voiceup_fund_entries e
  where e.workspace_id = p_workspace_id
    and e.campaign_id = v_scope;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'entityType', a.entity_type,
    'entityId', a.entity_id,
    'action', a.action,
    'actorUserId', a.actor_user_id,
    'createdAt', a.created_at
  ) order by a.created_at desc), '[]'::jsonb)
  into v_audit
  from (
    select *
    from public.voiceup_fund_audit_events
    where workspace_id = p_workspace_id
      and campaign_id = v_scope
    order by created_at desc
    limit 100
  ) a;

  return jsonb_build_object(
    'persistence', 'server_postgres',
    'onlinePaymentsEnabled', false,
    'currency', 'INR',
    'summary', jsonb_build_object(
      'plannedBudgetPaise', v_total_budget,
      'contributionsPaise', v_total_contrib,
      'expenditurePaise', v_total_expend,
      'netBalancePaise', v_total_contrib - v_total_expend,
      'budgetVariancePaise', v_total_budget - v_total_expend,
      'reconciledCount', v_reconciled_count,
      'approvedCount', v_approved_count,
      'activeEntryCount', v_active_count
    ),
    'budgets', v_budgets,
    'entries', v_entries,
    'auditEvents', v_audit
  );
end;
$$;

revoke all on function public.voiceup_fund_get_state(text, text) from public, anon;
grant execute on function public.voiceup_fund_get_state(text, text) to authenticated;

create or replace function public.voiceup_fund_upsert_budget(
  p_workspace_id text,
  p_campaign_id text,
  p_category text,
  p_planned_paise bigint,
  p_notes text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_row public.voiceup_fund_budgets%rowtype;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'fund_access_denied';
  end if;
  if nullif(btrim(coalesce(p_category, '')), '') is null
     or p_planned_paise is null or p_planned_paise < 0 or p_planned_paise > 9999999999999
     or char_length(btrim(coalesce(p_idempotency_key, ''))) < 8 then
    raise exception using errcode = '22023', message = 'fund_budget_invalid';
  end if;

  select * into v_row
  from public.voiceup_fund_budgets
  where workspace_id = p_workspace_id and idempotency_key = btrim(p_idempotency_key);
  if found then
    return jsonb_build_object('id', v_row.id, 'idempotentReplay', true);
  end if;

  insert into public.voiceup_fund_budgets (
    workspace_id, campaign_id, category, planned_paise, notes, idempotency_key, created_by
  ) values (
    p_workspace_id, v_scope, btrim(p_category), p_planned_paise, coalesce(btrim(p_notes), ''),
    btrim(p_idempotency_key), auth.uid()
  ) returning * into v_row;

  insert into public.voiceup_fund_audit_events (
    workspace_id, campaign_id, entity_type, entity_id, action, actor_user_id, after_json
  ) values (
    p_workspace_id, v_scope, 'budget', v_row.id, 'budget.created', auth.uid(), to_jsonb(v_row)
  );

  return jsonb_build_object('id', v_row.id, 'idempotentReplay', false);
end;
$$;

revoke all on function public.voiceup_fund_upsert_budget(text, text, text, bigint, text, text) from public, anon;
grant execute on function public.voiceup_fund_upsert_budget(text, text, text, bigint, text, text) to authenticated;

create or replace function public.voiceup_fund_archive_budget(
  p_workspace_id text,
  p_campaign_id text,
  p_budget_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_before public.voiceup_fund_budgets%rowtype;
  v_after public.voiceup_fund_budgets%rowtype;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'fund_access_denied';
  end if;

  select * into v_before
  from public.voiceup_fund_budgets
  where id = p_budget_id and workspace_id = p_workspace_id and campaign_id = v_scope
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'fund_budget_not_found';
  end if;

  update public.voiceup_fund_budgets
  set archived_at = coalesce(archived_at, clock_timestamp()),
      revision = revision + 1,
      updated_at = clock_timestamp()
  where id = p_budget_id
  returning * into v_after;

  insert into public.voiceup_fund_audit_events (
    workspace_id, campaign_id, entity_type, entity_id, action, actor_user_id, before_json, after_json
  ) values (
    p_workspace_id, v_scope, 'budget', v_after.id, 'budget.archived', auth.uid(), to_jsonb(v_before), to_jsonb(v_after)
  );

  return jsonb_build_object('id', v_after.id, 'archived', true);
end;
$$;

revoke all on function public.voiceup_fund_archive_budget(text, text, uuid) from public, anon;
grant execute on function public.voiceup_fund_archive_budget(text, text, uuid) to authenticated;

create or replace function public.voiceup_fund_record_entry(
  p_workspace_id text,
  p_campaign_id text,
  p_kind text,
  p_category text,
  p_label text,
  p_party_name text,
  p_amount_paise bigint,
  p_mode text,
  p_reference text,
  p_evidence_note text,
  p_entry_date date,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_row public.voiceup_fund_entries%rowtype;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'fund_access_denied';
  end if;
  if p_kind not in ('contribution', 'expenditure')
     or p_mode not in ('bank', 'upi', 'cash', 'in_kind', 'grant')
     or nullif(btrim(coalesce(p_label, '')), '') is null
     or p_amount_paise is null or p_amount_paise <= 0 or p_amount_paise > 9999999999999
     or char_length(btrim(coalesce(p_idempotency_key, ''))) < 8 then
    raise exception using errcode = '22023', message = 'fund_entry_invalid';
  end if;

  select * into v_row
  from public.voiceup_fund_entries
  where workspace_id = p_workspace_id and idempotency_key = btrim(p_idempotency_key);
  if found then
    return jsonb_build_object('id', v_row.id, 'idempotentReplay', true);
  end if;

  insert into public.voiceup_fund_entries (
    workspace_id, campaign_id, kind, category, label, party_name, amount_paise,
    mode, reference, evidence_note, entry_date, status, settlement_state,
    idempotency_key, created_by
  ) values (
    p_workspace_id, v_scope, p_kind,
    coalesce(nullif(btrim(p_category), ''), 'General'),
    btrim(p_label),
    coalesce(btrim(p_party_name), ''),
    p_amount_paise, p_mode,
    coalesce(btrim(p_reference), ''),
    coalesce(btrim(p_evidence_note), ''),
    coalesce(p_entry_date, current_date),
    'recorded', 'manual_unverified',
    btrim(p_idempotency_key), auth.uid()
  ) returning * into v_row;

  insert into public.voiceup_fund_audit_events (
    workspace_id, campaign_id, entity_type, entity_id, action, actor_user_id, after_json
  ) values (
    p_workspace_id, v_scope, 'entry', v_row.id, 'entry.recorded', auth.uid(), to_jsonb(v_row)
  );

  return jsonb_build_object('id', v_row.id, 'idempotentReplay', false);
end;
$$;

revoke all on function public.voiceup_fund_record_entry(text, text, text, text, text, text, bigint, text, text, text, date, text) from public, anon;
grant execute on function public.voiceup_fund_record_entry(text, text, text, text, text, text, bigint, text, text, text, date, text) to authenticated;

create or replace function public.voiceup_fund_transition_entry(
  p_workspace_id text,
  p_campaign_id text,
  p_entry_id uuid,
  p_action text,
  p_expected_revision integer,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_before public.voiceup_fund_entries%rowtype;
  v_after public.voiceup_fund_entries%rowtype;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'fund_access_denied';
  end if;
  if p_action not in ('approve', 'reconcile', 'unreconcile', 'void') then
    raise exception using errcode = '22023', message = 'fund_action_invalid';
  end if;

  select * into v_before
  from public.voiceup_fund_entries
  where id = p_entry_id and workspace_id = p_workspace_id and campaign_id = v_scope
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'fund_entry_not_found';
  end if;
  if v_before.revision <> p_expected_revision then
    raise exception using errcode = '40001', message = 'fund_revision_conflict';
  end if;
  if v_before.status = 'voided' then
    raise exception using errcode = '22023', message = 'fund_entry_already_voided';
  end if;

  if p_action = 'approve' then
    if v_before.status <> 'recorded' then
      raise exception using errcode = '22023', message = 'fund_invalid_transition';
    end if;
    update public.voiceup_fund_entries
    set status = 'approved', approved_by = auth.uid(), approved_at = clock_timestamp(),
        revision = revision + 1, updated_at = clock_timestamp()
    where id = p_entry_id returning * into v_after;
  elsif p_action = 'reconcile' then
    update public.voiceup_fund_entries
    set status = 'reconciled',
        settlement_state = 'manually_reconciled',
        approved_by = coalesce(approved_by, auth.uid()),
        approved_at = coalesce(approved_at, clock_timestamp()),
        reconciled_by = auth.uid(),
        reconciled_at = clock_timestamp(),
        revision = revision + 1,
        updated_at = clock_timestamp()
    where id = p_entry_id returning * into v_after;
  elsif p_action = 'unreconcile' then
    if v_before.status <> 'reconciled' then
      raise exception using errcode = '22023', message = 'fund_invalid_transition';
    end if;
    update public.voiceup_fund_entries
    set status = 'approved', settlement_state = 'manual_unverified',
        reconciled_by = null, reconciled_at = null,
        revision = revision + 1, updated_at = clock_timestamp()
    where id = p_entry_id returning * into v_after;
  elsif p_action = 'void' then
    if nullif(btrim(coalesce(p_reason, '')), '') is null then
      raise exception using errcode = '22023', message = 'fund_void_reason_required';
    end if;
    update public.voiceup_fund_entries
    set status = 'voided', settlement_state = 'manual_unverified',
        voided_by = auth.uid(), voided_at = clock_timestamp(),
        void_reason = btrim(p_reason),
        revision = revision + 1, updated_at = clock_timestamp()
    where id = p_entry_id returning * into v_after;
  end if;

  insert into public.voiceup_fund_audit_events (
    workspace_id, campaign_id, entity_type, entity_id, action, actor_user_id, before_json, after_json
  ) values (
    p_workspace_id, v_scope, 'entry', v_after.id, 'entry.' || p_action, auth.uid(), to_jsonb(v_before), to_jsonb(v_after)
  );

  return jsonb_build_object('id', v_after.id, 'status', v_after.status, 'revision', v_after.revision);
end;
$$;

revoke all on function public.voiceup_fund_transition_entry(text, text, uuid, text, integer, text) from public, anon;
grant execute on function public.voiceup_fund_transition_entry(text, text, uuid, text, integer, text) to authenticated;

commit;
