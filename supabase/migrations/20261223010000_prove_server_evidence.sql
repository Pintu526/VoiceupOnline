-- CampaignOS P1: Server-backed Prove Evidence Registry, Milestones & Accountability Summary
-- Migration timestamp strictly above 20261223000000.
-- Safe & additive: creates voiceup_prove_* tables and RPCs only; reuses existing
-- voiceup_can_manage_fund (or workspace/campaign admin scope) & reads authoritative
-- participation/scan/fund records without exposing PII.

begin;

create table if not exists public.voiceup_prove_evidence_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null check (char_length(btrim(campaign_id)) between 1 and 160),
  category text not null check (category in ('participation', 'consent', 'field_scan', 'financial', 'authority', 'milestone', 'media', 'other')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  summary text not null default '' check (char_length(summary) <= 2000),
  source_ref text not null default '' check (char_length(source_ref) <= 300),
  verification_state text not null default 'reported' check (verification_state in ('verified', 'reported', 'unverified', 'unavailable')),
  evidence_date date not null default current_date,
  sha256_hash text not null default '' check (char_length(sha256_hash) <= 128),
  idempotency_key text not null check (char_length(btrim(idempotency_key)) between 8 and 160),
  revision integer not null default 1 check (revision >= 1),
  recorded_by uuid references auth.users(id) on delete set null,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, idempotency_key)
);

create index if not exists idx_voiceup_prove_evidence_scope
  on public.voiceup_prove_evidence_items (workspace_id, campaign_id, evidence_date desc, created_at desc)
  where archived_at is null;

create table if not exists public.voiceup_prove_milestones (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null check (char_length(btrim(campaign_id)) between 1 and 160),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  target_label text not null default '' check (char_length(target_label) <= 160),
  outcome_summary text not null default '' check (char_length(outcome_summary) <= 1000),
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'evidence_submitted', 'verified', 'blocked')),
  due_date date,
  idempotency_key text not null check (char_length(btrim(idempotency_key)) between 8 and 160),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, idempotency_key)
);

create index if not exists idx_voiceup_prove_milestones_scope
  on public.voiceup_prove_milestones (workspace_id, campaign_id, created_at desc);

alter table public.voiceup_prove_evidence_items enable row level security;
alter table public.voiceup_prove_milestones enable row level security;

revoke all on public.voiceup_prove_evidence_items from public, anon, authenticated;
revoke all on public.voiceup_prove_milestones from public, anon, authenticated;

create or replace function public.voiceup_prove_get_state(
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
  v_evidence jsonb;
  v_milestones jsonb;
  v_fund_audit jsonb;
  v_verified_count bigint;
  v_reported_count bigint;
  v_unverified_count bigint;
  v_fund_contrib bigint := 0;
  v_fund_expend bigint := 0;
  v_fund_reconciled bigint := 0;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'prove_access_denied';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'category', e.category,
    'title', e.title,
    'summary', e.summary,
    'sourceRef', e.source_ref,
    'verificationState', e.verification_state,
    'evidenceDate', e.evidence_date,
    'sha256Hash', e.sha256_hash,
    'revision', e.revision,
    'verifiedAt', e.verified_at,
    'createdAt', e.created_at
  ) order by e.evidence_date desc, e.created_at desc), '[]'::jsonb),
  count(*) filter (where e.verification_state = 'verified'),
  count(*) filter (where e.verification_state = 'reported'),
  count(*) filter (where e.verification_state = 'unverified')
  into v_evidence, v_verified_count, v_reported_count, v_unverified_count
  from public.voiceup_prove_evidence_items e
  where e.workspace_id = p_workspace_id
    and e.campaign_id = v_scope
    and e.archived_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'title', m.title,
    'targetLabel', m.target_label,
    'outcomeSummary', m.outcome_summary,
    'status', m.status,
    'dueDate', m.due_date,
    'revision', m.revision,
    'updatedAt', m.updated_at
  ) order by m.created_at desc), '[]'::jsonb)
  into v_milestones
  from public.voiceup_prove_milestones m
  where m.workspace_id = p_workspace_id
    and m.campaign_id = v_scope;

  select coalesce(sum(case when status <> 'voided' and kind = 'contribution' then amount_paise else 0 end), 0),
         coalesce(sum(case when status <> 'voided' and kind = 'expenditure' then amount_paise else 0 end), 0),
         count(*) filter (where status = 'reconciled')
  into v_fund_contrib, v_fund_expend, v_fund_reconciled
  from public.voiceup_fund_entries
  where workspace_id = p_workspace_id
    and campaign_id = v_scope;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'action', a.action,
    'entityType', a.entity_type,
    'createdAt', a.created_at
  ) order by a.created_at desc), '[]'::jsonb)
  into v_fund_audit
  from (
    select id, action, entity_type, created_at
    from public.voiceup_fund_audit_events
    where workspace_id = p_workspace_id
      and campaign_id = v_scope
    order by created_at desc
    limit 50
  ) a;

  return jsonb_build_object(
    'persistence', 'server_postgres',
    'summary', jsonb_build_object(
      'verifiedEvidenceCount', v_verified_count,
      'reportedEvidenceCount', v_reported_count,
      'unverifiedEvidenceCount', v_unverified_count,
      'milestoneCount', jsonb_array_length(v_milestones),
      'fundContributionsPaise', v_fund_contrib,
      'fundExpenditurePaise', v_fund_expend,
      'fundReconciledCount', v_fund_reconciled
    ),
    'evidenceItems', v_evidence,
    'milestones', v_milestones,
    'fundAuditFeed', v_fund_audit
  );
end;
$$;

revoke all on function public.voiceup_prove_get_state(text, text) from public, anon;
grant execute on function public.voiceup_prove_get_state(text, text) to authenticated;

create or replace function public.voiceup_prove_add_evidence(
  p_workspace_id text,
  p_campaign_id text,
  p_category text,
  p_title text,
  p_summary text,
  p_source_ref text,
  p_verification_state text,
  p_evidence_date date,
  p_sha256_hash text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_row public.voiceup_prove_evidence_items%rowtype;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'prove_access_denied';
  end if;
  if p_category not in ('participation', 'consent', 'field_scan', 'financial', 'authority', 'milestone', 'media', 'other')
     or p_verification_state not in ('reported', 'unverified', 'unavailable')
     or nullif(btrim(coalesce(p_title, '')), '') is null
     or char_length(btrim(coalesce(p_idempotency_key, ''))) < 8 then
    raise exception using errcode = '22023', message = 'prove_evidence_invalid';
  end if;

  select * into v_row
  from public.voiceup_prove_evidence_items
  where workspace_id = p_workspace_id and idempotency_key = btrim(p_idempotency_key);
  if found then
    return jsonb_build_object('id', v_row.id, 'idempotentReplay', true);
  end if;

  insert into public.voiceup_prove_evidence_items (
    workspace_id, campaign_id, category, title, summary, source_ref,
    verification_state, evidence_date, sha256_hash, idempotency_key, recorded_by
  ) values (
    p_workspace_id, v_scope, p_category, btrim(p_title), coalesce(btrim(p_summary), ''),
    coalesce(btrim(p_source_ref), ''), p_verification_state, coalesce(p_evidence_date, current_date),
    coalesce(btrim(p_sha256_hash), ''), btrim(p_idempotency_key), auth.uid()
  ) returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'idempotentReplay', false);
end;
$$;

revoke all on function public.voiceup_prove_add_evidence(text, text, text, text, text, text, text, date, text, text) from public, anon;
grant execute on function public.voiceup_prove_add_evidence(text, text, text, text, text, text, text, date, text, text) to authenticated;

create or replace function public.voiceup_prove_verify_evidence(
  p_workspace_id text,
  p_campaign_id text,
  p_evidence_id uuid,
  p_expected_revision integer,
  p_target_state text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_before public.voiceup_prove_evidence_items%rowtype;
  v_after public.voiceup_prove_evidence_items%rowtype;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'prove_access_denied';
  end if;
  if p_target_state not in ('verified', 'reported', 'unverified') then
    raise exception using errcode = '22023', message = 'prove_state_invalid';
  end if;

  select * into v_before
  from public.voiceup_prove_evidence_items
  where id = p_evidence_id and workspace_id = p_workspace_id and campaign_id = v_scope and archived_at is null
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'prove_evidence_not_found';
  end if;
  if v_before.revision <> p_expected_revision then
    raise exception using errcode = '40001', message = 'prove_revision_conflict';
  end if;

  update public.voiceup_prove_evidence_items
  set verification_state = p_target_state,
      verified_by = case when p_target_state = 'verified' then auth.uid() else null end,
      verified_at = case when p_target_state = 'verified' then clock_timestamp() else null end,
      revision = revision + 1,
      updated_at = clock_timestamp()
  where id = p_evidence_id returning * into v_after;

  return jsonb_build_object('id', v_after.id, 'verificationState', v_after.verification_state, 'revision', v_after.revision);
end;
$$;

revoke all on function public.voiceup_prove_verify_evidence(text, text, uuid, integer, text) from public, anon;
grant execute on function public.voiceup_prove_verify_evidence(text, text, uuid, integer, text) to authenticated;

create or replace function public.voiceup_prove_add_milestone(
  p_workspace_id text,
  p_campaign_id text,
  p_title text,
  p_target_label text,
  p_outcome_summary text,
  p_status text,
  p_due_date date,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_scope text := coalesce(nullif(btrim(p_campaign_id), ''), '__workspace__');
  v_row public.voiceup_prove_milestones%rowtype;
begin
  if not public.voiceup_can_manage_fund(p_workspace_id, v_scope) then
    raise exception using errcode = '42501', message = 'prove_access_denied';
  end if;
  if p_status not in ('planned', 'in_progress', 'evidence_submitted', 'verified', 'blocked')
     or nullif(btrim(coalesce(p_title, '')), '') is null
     or char_length(btrim(coalesce(p_idempotency_key, ''))) < 8 then
    raise exception using errcode = '22023', message = 'prove_milestone_invalid';
  end if;

  select * into v_row
  from public.voiceup_prove_milestones
  where workspace_id = p_workspace_id and idempotency_key = btrim(p_idempotency_key);
  if found then
    return jsonb_build_object('id', v_row.id, 'idempotentReplay', true);
  end if;

  insert into public.voiceup_prove_milestones (
    workspace_id, campaign_id, title, target_label, outcome_summary, status, due_date, idempotency_key, created_by
  ) values (
    p_workspace_id, v_scope, btrim(p_title), coalesce(btrim(p_target_label), ''),
    coalesce(btrim(p_outcome_summary), ''), p_status, p_due_date, btrim(p_idempotency_key), auth.uid()
  ) returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'idempotentReplay', false);
end;
$$;

revoke all on function public.voiceup_prove_add_milestone(text, text, text, text, text, text, date, text) from public, anon;
grant execute on function public.voiceup_prove_add_milestone(text, text, text, text, text, text, date, text) to authenticated;

commit;
