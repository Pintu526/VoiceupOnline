-- The commercial terms of a workspace belong to VoiceUp, not to the browser that saves the workspace.
-- Until now plan, state, limits, credits and features were stored only inside the workspace document, and a save from an administrator's
-- browser could replace them.
--   * public.voiceup_workspace_subscriptions holds the terms. The copy in the workspace document stays, because every existing function
--     reads it there; a trigger keeps that copy equal to the record, whoever writes the document.
--   * The terms change only through (1) a save by a VoiceUp platform administrator, which the existing checked function verifies again in
--     the database, or (2) public.voiceup_set_workspace_subscription, for billing and platform administration on the server.
--   * Two things still happen by themselves, as before: a trial without an end date starts to run with the first publication, and a
--     change of plan that was scheduled takes effect on its date.
--   * Every change is written down with before, after, person, source and reference. The table cannot be changed afterwards.
-- Existing workspaces keep the terms they have at this moment. No row of public.voiceup_workspaces is changed.
begin;

create table if not exists public.voiceup_workspace_subscriptions (
  workspace_id text primary key references public.voiceup_workspaces(id) on delete cascade,
  terms jsonb not null check (jsonb_typeof(terms) = 'object'),
  version integer not null default 1 check (version > 0),
  source text not null,
  updated_by uuid,
  updated_at timestamptz not null default clock_timestamp()
);
create table if not exists public.voiceup_workspace_subscription_events (
  event_id bigint generated always as identity primary key,
  workspace_id text not null,
  version integer not null,
  source text not null,
  previous_terms jsonb,
  terms jsonb not null,
  actor_user_id uuid,
  reason text,
  reference text,
  at timestamptz not null default clock_timestamp()
);
create unique index if not exists voiceup_workspace_subscription_events_once on public.voiceup_workspace_subscription_events (workspace_id, source, reference) where reference is not null;
create index if not exists voiceup_workspace_subscription_events_by_workspace on public.voiceup_workspace_subscription_events (workspace_id, event_id);
-- Permission for one change in one transaction. Only the functions below write here.
create table public.voiceup_subscription_permits (
  transaction_id xid8 not null, workspace_id text not null, source text not null, actor_user_id uuid, reason text, reference text,
  primary key (transaction_id, workspace_id)
);
alter table public.voiceup_workspace_subscriptions enable row level security;
alter table public.voiceup_workspace_subscription_events enable row level security;
alter table public.voiceup_subscription_permits enable row level security;

create function public.voiceup_subscription_fields() returns text[] language sql immutable set search_path = pg_catalog as $$
  select array['plan', 'subscriptionStatus', 'trialEndsAt', 'subscriptionId', 'renewsAt', 'billingCadence', 'billingCycleAnchor', 'paymentReference',
    'suspendedAt', 'suspendedReason', 'cancelledAt', 'cancelAtPeriodEnd', 'scheduledPlanChange', 'addOns', 'entitlementAuditLog',
    'monthlySignatureLimit', 'monthlyScanLimit', 'monthlyMessageLimit', 'bonusSignatureCredits', 'bonusScanCredits', 'bonusMessageCredits',
    'bonusStorageMb', 'bonusOperatorSeats', 'bonusSmsCredits', 'bonusWhatsappCredits', 'bonusOcrPages', 'bonusAiCredits', 'seats',
    'enabledFeatureKeys', 'customBranding', 'customDomain', 'prepaidWalletEnabled', 'prepaidWalletMode', 'signaturePriceInr', 'signatureWalletBalanceInr']
$$;
create function public.voiceup_subscription_terms(p_organization jsonb) returns jsonb language sql immutable set search_path = pg_catalog, public as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(case when jsonb_typeof(p_organization) = 'object' then p_organization else '{}'::jsonb end)
    where key = any (public.voiceup_subscription_fields())
$$;
-- The limits of each plan, as in src/data.ts; a test compares the two.
create function public.voiceup_subscription_plan_limits(p_plan text) returns jsonb language sql immutable set search_path = pg_catalog as $$
  select case p_plan when 'Free Trial' then '{"monthlySignatureLimit": 100, "monthlyScanLimit": 10, "monthlyMessageLimit": 0}'::jsonb
    when 'Starter' then '{"monthlySignatureLimit": 1000, "monthlyScanLimit": 100, "monthlyMessageLimit": 500}'::jsonb
    when 'Growth' then '{"monthlySignatureLimit": 25000, "monthlyScanLimit": 2000, "monthlyMessageLimit": 10000}'::jsonb
    when 'Pro Movement' then '{"monthlySignatureLimit": 100000, "monthlyScanLimit": 10000, "monthlyMessageLimit": 50000}'::jsonb
    when 'Enterprise' then '{"monthlySignatureLimit": 500000, "monthlyScanLimit": 50000, "monthlyMessageLimit": 250000}'::jsonb end
$$;
-- Only what changes is checked, so that older values that were accepted before do not block an unrelated change.
create function public.voiceup_check_subscription_change(p_before jsonb, p_after jsonb) returns void language plpgsql immutable set search_path = pg_catalog as $$
declare k text; v jsonb;
begin
  for k, v in select key, value from jsonb_each(p_after) where value is distinct from p_before -> key loop
    if k = 'plan' and not coalesce(v #>> '{}' in ('Free Trial', 'Starter', 'Growth', 'Pro Movement', 'Enterprise', 'Professional'), false)
      or k = 'subscriptionStatus' and not coalesce(v #>> '{}' in ('Trial', 'Active', 'Past due', 'Cancelled', 'Suspended'), false)
      or k in ('trialEndsAt', 'renewsAt') and not coalesce(v #>> '{}' = '' or (v #>> '{}' ~ '^\d{4}-\d{2}-\d{2}' and pg_input_is_valid(left(v #>> '{}', 10), 'date')), v = 'null'::jsonb)
      or (k in ('monthlySignatureLimit', 'monthlyScanLimit', 'monthlyMessageLimit', 'seats', 'signaturePriceInr', 'signatureWalletBalanceInr') or k like 'bonus%')
        and (jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 0 and 1000000000)
      or k in ('customBranding', 'cancelAtPeriodEnd', 'prepaidWalletEnabled') and jsonb_typeof(v) not in ('boolean', 'null')
      or k in ('enabledFeatureKeys', 'addOns', 'entitlementAuditLog') and jsonb_typeof(v) <> 'array'
      or k = 'scheduledPlanChange' and jsonb_typeof(v) not in ('object', 'null')
    then raise exception using errcode = '22023', message = 'subscription_value_invalid', detail = k; end if;
  end loop;
end $$;

create function public.voiceup_permit_subscription_change(p_workspace_id text, p_source text, p_actor_user_id uuid, p_reason text default null, p_reference text default null)
returns void language sql security definer set search_path = pg_catalog, public as $$
  delete from public.voiceup_subscription_permits where workspace_id = p_workspace_id; -- one left by a save that changed nothing
  insert into public.voiceup_subscription_permits values (pg_current_xact_id(), p_workspace_id, p_source, p_actor_user_id, p_reason, p_reference)
  on conflict (transaction_id, workspace_id) do update set source = excluded.source, actor_user_id = excluded.actor_user_id, reason = excluded.reason, reference = excluded.reference
$$;

create function public.voiceup_guard_subscription_authority() returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare held jsonb; asked jsonb; next jsonb; r public.voiceup_workspace_subscriptions; permit public.voiceup_subscription_permits; v_source text; due jsonb;
begin
  if jsonb_typeof(new.data -> 'organization') is distinct from 'object' then return new; end if; -- other rules refuse such a document
  if tg_op = 'INSERT' then return new; end if; -- the record is made right after it, from what the server created
  delete from public.voiceup_subscription_permits where transaction_id = pg_current_xact_id() and workspace_id = new.id returning * into permit;
  select * into r from public.voiceup_workspace_subscriptions where workspace_id = new.id for update;
  held := case when r.workspace_id is null then public.voiceup_subscription_terms(old.data -> 'organization') else r.terms end;
  asked := public.voiceup_subscription_terms(new.data -> 'organization');
  next := held;
  if permit.workspace_id is not null then
    next := asked; v_source := permit.source; perform public.voiceup_check_subscription_change(held, next);
  else
    due := held -> 'scheduledPlanChange';
    if jsonb_typeof(due) = 'object' and due ->> 'effectiveAt' ~ '^\d{4}-\d{2}-\d{2}' and pg_input_is_valid(left(due ->> 'effectiveAt', 10), 'date')
      and left(due ->> 'effectiveAt', 10)::date < current_date and public.voiceup_subscription_plan_limits(due ->> 'toPlan') is not null then
      next := held || public.voiceup_subscription_plan_limits(due ->> 'toPlan') || jsonb_build_object('plan', due ->> 'toPlan', 'scheduledPlanChange', null); v_source := 'scheduled_change';
    end if;
    -- It can only start to run out: a trial without an end gets one, at most two days ahead (the day differs between time zones).
    if next ->> 'subscriptionStatus' = 'Trial' and coalesce(next ->> 'trialEndsAt', '') = '' and asked ->> 'trialEndsAt' ~ '^\d{4}-\d{2}-\d{2}$'
      and pg_input_is_valid(asked ->> 'trialEndsAt', 'date') and (asked ->> 'trialEndsAt')::date <= current_date + 2 then
      next := next || jsonb_build_object('trialEndsAt', asked -> 'trialEndsAt'); v_source := coalesce(v_source, 'trial_started');
    end if;
  end if;
  if next is distinct from asked then
    new.data := jsonb_set(new.data, '{organization}', ((new.data -> 'organization') - public.voiceup_subscription_fields()) || next);
  end if;
  if r.workspace_id is null then
    insert into public.voiceup_workspace_subscriptions (workspace_id, terms, source) values (new.id, held, 'adopted') returning * into r;
    insert into public.voiceup_workspace_subscription_events (workspace_id, version, source, terms) values (new.id, 1, 'adopted', held);
  end if;
  if next is distinct from held then
    update public.voiceup_workspace_subscriptions set terms = next, version = version + 1, source = v_source, updated_by = permit.actor_user_id, updated_at = clock_timestamp() where workspace_id = new.id returning * into r;
    insert into public.voiceup_workspace_subscription_events (workspace_id, version, source, previous_terms, terms, actor_user_id, reason, reference)
      values (new.id, r.version, v_source, held, next, permit.actor_user_id, permit.reason, permit.reference);
  end if;
  return new;
end $$;
create function public.voiceup_record_new_subscription() returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v jsonb := public.voiceup_subscription_terms(new.data -> 'organization');
begin
  insert into public.voiceup_workspace_subscriptions (workspace_id, terms, source) values (new.id, v, 'workspace_created');
  insert into public.voiceup_workspace_subscription_events (workspace_id, version, source, terms) values (new.id, 1, 'workspace_created', v);
  return null;
end $$;
create or replace function public.voiceup_keep_subscription_events() returns trigger language plpgsql set search_path = pg_catalog as $$
begin raise exception using errcode = '42501', message = 'subscription_history_is_final'; end $$;

-- Billing and platform administration on the server. The same reference counts once.
create function public.voiceup_set_workspace_subscription(p_workspace_id text, p_changes jsonb, p_expected_version integer, p_source text, p_actor_user_id uuid default null, p_reason text default null, p_reference text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare w public.voiceup_workspaces; r public.voiceup_workspace_subscriptions; e public.voiceup_workspace_subscription_events; v_reference text := nullif(btrim(coalesce(p_reference, '')), '');
begin
  if jsonb_typeof(p_changes) is distinct from 'object' or p_changes = '{}'::jsonb then raise exception using errcode = '22023', message = 'subscription_change_required'; end if;
  if exists (select 1 from jsonb_object_keys(p_changes) k where k <> all (public.voiceup_subscription_fields())) then raise exception using errcode = '22023', message = 'subscription_field_unknown'; end if;
  if p_source = 'platform_admin' then
    if p_actor_user_id is null or not (exists (select 1 from public.organization_members where user_id = p_actor_user_id and role = 'platform_owner')
      or exists (select 1 from public.voiceup_workspace_members where user_id = p_actor_user_id and role = 'platform_owner' and active)) then
      raise exception using errcode = '42501', message = 'subscription_authority_required'; end if;
  elsif p_source = 'billing' then
    if v_reference is null or char_length(v_reference) not between 3 and 200 then raise exception using errcode = '22023', message = 'billing_reference_required'; end if;
  else raise exception using errcode = '42501', message = 'subscription_authority_required'; end if;
  select * into w from public.voiceup_workspaces where id = p_workspace_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'workspace_not_found'; end if;
  select * into r from public.voiceup_workspace_subscriptions where workspace_id = p_workspace_id for update;
  if v_reference is not null then
    select * into e from public.voiceup_workspace_subscription_events where workspace_id = p_workspace_id and source = p_source and reference = v_reference;
    if found then return jsonb_build_object('workspaceId', p_workspace_id, 'version', e.version, 'terms', e.terms, 'replayed', true); end if;
  end if;
  if p_expected_version is distinct from r.version then raise exception using errcode = '40001', message = 'subscription_stale'; end if;
  perform public.voiceup_permit_subscription_change(p_workspace_id, p_source, p_actor_user_id, p_reason, v_reference);
  update public.voiceup_workspaces set data = jsonb_set(data, '{organization}', ((data -> 'organization') - public.voiceup_subscription_fields()) || r.terms || p_changes),
    updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond') where id = p_workspace_id;
  select * into r from public.voiceup_workspace_subscriptions where workspace_id = p_workspace_id;
  return jsonb_build_object('workspaceId', p_workspace_id, 'version', r.version, 'terms', r.terms, 'replayed', false);
end $$;

-- The save of a platform administrator is checked in the database already; there, and only there, it may carry new terms.
do $$
declare v text := pg_get_functiondef('public.voiceup_cp2_commit_authorized_workspace(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text,text,text,uuid)'::regprocedure);
  a text := 'if p_expected_role is distinct from ''platform_owner'' then raise exception using errcode=''42501'',message=''cp2_role_changed''; end if;';
begin
  if (length(v) - length(replace(v, a, ''))) <> length(a) then raise exception 'voiceup_cp2_commit_authorized_workspace is not the expected version'; end if;
  execute replace(v, a, a || chr(10) || '  perform public.voiceup_permit_subscription_change(p_workspace_id,''platform_admin_save'',p_actor_user_id);');
end $$;

lock table public.voiceup_workspaces in share row exclusive mode;
-- What every workspace has now. After a rollback and a second installation the newest document counts.
with now_held as (
  insert into public.voiceup_workspace_subscriptions as s (workspace_id, terms, source)
  select id, public.voiceup_subscription_terms(data -> 'organization'), 'adopted' from public.voiceup_workspaces
  on conflict (workspace_id) do update set terms = excluded.terms, source = 'adopted', version = s.version + 1, updated_by = null, updated_at = clock_timestamp() where s.terms is distinct from excluded.terms
  returning workspace_id, version, terms)
insert into public.voiceup_workspace_subscription_events (workspace_id, version, source, terms) select workspace_id, version, 'adopted', terms from now_held;

-- The name puts it before the other triggers, so that they see the terms that count.
create trigger aa_voiceup_subscription_authority before insert or update of data on public.voiceup_workspaces for each row execute function public.voiceup_guard_subscription_authority();
create trigger aa_voiceup_subscription_record after insert on public.voiceup_workspaces for each row execute function public.voiceup_record_new_subscription();
create or replace trigger voiceup_keep_subscription_events before update or delete or truncate on public.voiceup_workspace_subscription_events for each statement execute function public.voiceup_keep_subscription_events();

revoke all on table public.voiceup_workspace_subscriptions, public.voiceup_workspace_subscription_events, public.voiceup_subscription_permits from public, anon, authenticated, service_role;
grant select on table public.voiceup_workspace_subscriptions, public.voiceup_workspace_subscription_events to service_role;
do $$ declare f text; begin
  foreach f in array array['voiceup_subscription_fields()', 'voiceup_subscription_terms(jsonb)', 'voiceup_subscription_plan_limits(text)', 'voiceup_check_subscription_change(jsonb,jsonb)', 'voiceup_permit_subscription_change(text,text,uuid,text,text)',
    'voiceup_guard_subscription_authority()', 'voiceup_record_new_subscription()', 'voiceup_keep_subscription_events()', 'voiceup_set_workspace_subscription(text,jsonb,integer,text,uuid,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
  grant execute on function public.voiceup_set_workspace_subscription(text, jsonb, integer, text, uuid, text, text) to service_role;
end $$;
notify pgrst, 'reload schema';
commit;
