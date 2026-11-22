-- GauPoints partial redemption foundation.
-- DEVELOPMENT ONLY. Redemption remains disabled.
-- Do not remove voiceup_gp_config_noncash_check in this migration.

do $check$
begin
  if to_regclass('public.voiceup_gp_wallets') is null
     or to_regclass('public.voiceup_gp_ledger') is null
     or to_regclass('public.voiceup_gp_campaign_configuration') is null then
    raise exception 'gaupoints:redemption_dependencies_missing';
  end if;
end;
$check$;

create table public.voiceup_gp_redemption_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  supporter_id text not null,
  request_key text not null check (length(request_key) between 20 and 160),
  points_requested bigint not null check (points_requested > 0),
  status text not null default 'pending'
    check (status = 'pending'),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  unique (workspace_id, campaign_id, request_key),
  foreign key (workspace_id, campaign_id, supporter_id)
    references public.voiceup_gp_wallets(workspace_id, campaign_id, supporter_id)
    on delete restrict
);

create index voiceup_gp_redemption_requests_supporter_idx
  on public.voiceup_gp_redemption_requests
  (workspace_id, campaign_id, supporter_id, created_at desc);

alter table public.voiceup_gp_redemption_requests
  enable row level security;

revoke all on table public.voiceup_gp_redemption_requests
  from public, anon, authenticated;

grant select, insert
  on public.voiceup_gp_redemption_requests
  to service_role;

comment on table public.voiceup_gp_redemption_requests is
  'Disabled-by-default GauPoints redemption request foundation. No wallet deduction or redemption activation is provided by this migration.';
-- Extend the immutable ledger to recognize redemption debits.
-- This does not enable redemption or grant spending permission.
alter table public.voiceup_gp_ledger
  drop constraint voiceup_gp_ledger_event_kind_check;

alter table public.voiceup_gp_ledger
  add constraint voiceup_gp_ledger_event_kind_check
  check (event_kind in (
    'verified_signing',
    'verified_referral',
    'round_contribution',
    'upstream_receipt',
    'pending_contribution',
    'round_completion',
    'redemption_debit'
  ));

alter table public.voiceup_gp_ledger
  add constraint voiceup_gp_ledger_redemption_debit_check
  check (event_kind <> 'redemption_debit' or points < 0);
-- Atomic redemption executor. Deliberately inactive while redeemable=false.
-- Caller eligibility and approval workflow must be added before activation.
create or replace function public.voiceup_gp_execute_partial_redemption(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_id text,
  p_request_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_request public.voiceup_gp_redemption_requests%rowtype;
  v_balance bigint;
  v_event_key text;
  v_existing public.voiceup_gp_ledger%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501',
      message = 'gaupoints:service_role_required';
  end if;

  if nullif(btrim(p_workspace_id), '') is null
     or nullif(btrim(p_campaign_id), '') is null
     or nullif(btrim(p_supporter_id), '') is null
     or nullif(btrim(p_request_key), '') is null then
    raise exception 'gaupoints:invalid_redemption_request';
  end if;

  -- Explicit redemption activation fence.
  if not exists (
    select 1
    from public.voiceup_gp_campaign_configuration
    where workspace_id = p_workspace_id
      and campaign_id = p_campaign_id
      and enabled = true
      and redeemable = true
  ) then
    raise exception 'gaupoints:redemption_disabled';
  end if;

  select * into v_request
  from public.voiceup_gp_redemption_requests
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and supporter_id = p_supporter_id
    and request_key = p_request_key
  for update;

  if not found or v_request.status <> 'approved' then
    raise exception 'gaupoints:redemption_request_not_pending';
  end if;

  v_event_key := public.voiceup_gp_sha256_hex(
    jsonb_build_array(
      'gaupoints-redemption',
      p_workspace_id,
      p_campaign_id,
      p_request_key
    )::text
  );

  perform pg_advisory_xact_lock(hashtextextended(v_event_key, 0));

  select * into v_existing
  from public.voiceup_gp_ledger
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and event_key = v_event_key;

  if found then
    raise exception 'gaupoints:duplicate_redemption';
  end if;

  select balance into v_balance
  from public.voiceup_gp_wallets
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and supporter_id = p_supporter_id
  for update;

  if v_balance is null or v_balance < v_request.points_requested then
    raise exception 'gaupoints:insufficient_balance';
  end if;

  insert into public.voiceup_gp_ledger (
    workspace_id, campaign_id, supporter_id,
    event_key, event_kind, points, reference_key
  )
  values (
    p_workspace_id, p_campaign_id, p_supporter_id,
    v_event_key, 'redemption_debit',
    -v_request.points_requested, p_request_key
  );

  update public.voiceup_gp_wallets
  set balance = balance - v_request.points_requested,
      updated_at = now()
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and supporter_id = p_supporter_id;

  return jsonb_build_object(
    'applied', true,
    'pointsRedeemed', v_request.points_requested,
    'remainingBalance', v_balance - v_request.points_requested
  );
end;
$function$;

revoke all on function public.voiceup_gp_execute_partial_redemption(
  text, text, text, text
) from public, anon, authenticated;

grant execute on function public.voiceup_gp_execute_partial_redemption(
  text, text, text, text
) to service_role;
-- Protect request identity and financial terms at database level.
-- Approval remains unavailable until a separate verified workflow exists.
create function public.voiceup_gp_redemption_request_integrity_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $guard$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending'
       or new.reviewed_at is not null then
      raise exception 'gaupoints:invalid_initial_redemption_status';
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'gaupoints:redemption_request_delete_forbidden';
  end if;

  if tg_op = 'UPDATE' then
    if row(
      new.id,
      new.workspace_id,
      new.campaign_id,
      new.supporter_id,
      new.request_key,
      new.points_requested,
      new.created_at
    ) is distinct from row(
      old.id,
      old.workspace_id,
      old.campaign_id,
      old.supporter_id,
      old.request_key,
      old.points_requested,
      old.created_at
    ) then
      raise exception 'gaupoints:redemption_request_terms_immutable';
    end if;

    if new.status is distinct from old.status
       or new.reviewed_at is distinct from old.reviewed_at then
      raise exception 'gaupoints:redemption_approval_not_implemented';
    end if;
  end if;

  return new;
end;
$guard$;

create trigger voiceup_gp_redemption_request_integrity
before insert or update or delete
on public.voiceup_gp_redemption_requests
for each row
execute function public.voiceup_gp_redemption_request_integrity_guard();

revoke all on function
  public.voiceup_gp_redemption_request_integrity_guard()
from public, anon, authenticated;