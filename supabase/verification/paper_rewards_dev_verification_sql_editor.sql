-- GENERATED. PAPER REWARDS verification for hosted DEVELOPMENT only. Applies 20261216110000_fc_paper_participant_rewards_and_certificates.sql in a transaction and ROLLS BACK.
BEGIN;

DO $pre$
DECLARE bad text[] := '{}'; v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['20261216090000','20261216100000'] LOOP
    IF NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = v) THEN bad := bad || ('core incremental not applied yet: ' || v); END IF;
  END LOOP;
  FOREACH v IN ARRAY ARRAY['voiceup_supporter_accounts','voiceup_supporter_account_claim_grants','voiceup_signing_creation_provenance','voiceup_gp_wallets','voiceup_gp_ledger','voiceup_gp_campaign_configuration','voiceup_participation_certificates','voiceup_campaign_certificate_templates','voiceup_paper_supporter_activation_grants'] LOOP
    IF to_regclass('public.' || v) IS NULL THEN bad := bad || ('shared table missing ' || v); END IF;
  END LOOP;
  IF array_length(bad,1) > 0 THEN RAISE EXCEPTION 'PAPER REWARDS PREFLIGHT FAIL: %', bad; END IF;
  RAISE NOTICE 'PAPER REWARDS PREFLIGHT PASS';
END $pre$;
-- Field Collection paper participants -> shared Universal Identity / GauPoints / certificate engines.
-- Development migration, NOT applied. Incremental; edits no applied migration.
-- Reuses voiceup_supporter_accounts, voiceup_gp_wallets/ledger/configuration and the certificate tables + issuer.
-- Paper provenance is explicit (paper_activation_grant_id); no online claim-grant id is fabricated.
-- (outer transaction) BEGIN removed
do $guard$
begin
  if to_regclass('public.voiceup_supporter_accounts') is null
    or to_regclass('public.voiceup_paper_supporter_activation_grants') is null
    or to_regclass('public.voiceup_scan_supporters') is null
    or to_regclass('public.voiceup_gp_wallets') is null
    or to_regclass('public.voiceup_gp_ledger') is null
    or to_regclass('public.voiceup_gp_campaign_configuration') is null
    or to_regclass('public.voiceup_participation_certificates') is null
    or to_regprocedure('public.voiceup_issue_owned_participation_certificate(uuid,text)') is null
    or to_regprocedure('public.voiceup_gp_sha256_hex(text)') is null then
    raise exception 'fc_paper_rewards:shared_dependencies_missing';
  end if;
end $guard$;

-- 1. Explicit paper provenance on the shared account table (online rows are untouched).
alter table public.voiceup_supporter_accounts alter column claim_grant_id drop not null;
alter table public.voiceup_supporter_accounts
  add column if not exists paper_activation_grant_id uuid
  references public.voiceup_paper_supporter_activation_grants(id) on delete restrict;
create unique index if not exists voiceup_supporter_accounts_paper_grant_uidx
  on public.voiceup_supporter_accounts (paper_activation_grant_id) where paper_activation_grant_id is not null;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'voiceup_supporter_accounts_provenance_check') then
    alter table public.voiceup_supporter_accounts add constraint voiceup_supporter_accounts_provenance_check
      check (claim_grant_id is not null or paper_activation_grant_id is not null);
  end if;
end $c$;

-- 2. Claim guard: the online rule is unchanged; a row without a claim grant is accepted ONLY when it cites a
--    paper activation grant that is claimed by the same auth user for the same workspace/campaign/supporter.
create or replace function public.voiceup_guard_supporter_account_claim()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.claim_grant_id is null then
    if new.paper_activation_grant_id is not null and exists (
      select 1 from public.voiceup_paper_supporter_activation_grants g
      where g.id = new.paper_activation_grant_id and g.status = 'claimed'
        and g.claimed_by_user_id = new.auth_user_id
        and g.workspace_id = new.workspace_id and g.campaign_id = new.campaign_id
        and g.supporter_id = new.supporter_id
      for share of g
    ) then
      return new;
    end if;
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;
  if not exists (
    select 1 from public.voiceup_supporter_account_claim_grants grant_row
    join public.voiceup_signing_creation_provenance proof
      on proof.workspace_id = grant_row.workspace_id and proof.campaign_id = grant_row.campaign_id
      and proof.supporter_id = grant_row.supporter_id and proof.completed_signing_hash = grant_row.signing_proof_hash
    where grant_row.id = new.claim_grant_id and grant_row.claim_kind = 'fresh_signing'
      and grant_row.workspace_id = new.workspace_id and grant_row.campaign_id = new.campaign_id
      and grant_row.supporter_id = new.supporter_id
    for share of grant_row
  ) then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;
  return new;
end $$;
revoke all on function public.voiceup_guard_supporter_account_claim() from public, anon, authenticated, service_role;

-- 3. Visible, retryable outcome per paper participant and step (never silent exclusion).
create table if not exists public.voiceup_fc_paper_reward_events (
  workspace_id text not null,
  campaign_id text not null,
  supporter_id text not null,
  kind text not null check (kind in ('account','gaupoints','certificate')),
  status text not null check (status in ('applied','already_done','not_eligible','failed')),
  reason text,
  attempts integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, campaign_id, supporter_id, kind)
);
alter table public.voiceup_fc_paper_reward_events enable row level security;
revoke all on public.voiceup_fc_paper_reward_events from public, anon, authenticated;
grant select, insert, update on public.voiceup_fc_paper_reward_events to service_role;

create or replace function public.voiceup_fc_paper_record_event(
  p_ws text, p_campaign text, p_supporter text, p_kind text, p_status text, p_reason text
) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.voiceup_fc_paper_reward_events(workspace_id,campaign_id,supporter_id,kind,status,reason)
  values (p_ws,p_campaign,p_supporter,p_kind,p_status,left(p_reason,200))
  on conflict (workspace_id,campaign_id,supporter_id,kind) do update
    set status = excluded.status, reason = excluded.reason,
        attempts = public.voiceup_fc_paper_reward_events.attempts + 1, updated_at = now();
$$;

-- 4. GauPoints: same wallet, ledger, configuration, event kind and idempotency as the online award; only the
--    evidence source differs (approved + verified + activated scan supporter instead of workspace signer JSON).
create or replace function public.voiceup_fc_paper_award_gaupoints_v1(p_grant_id uuid, p_account_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  g public.voiceup_paper_supporter_activation_grants%rowtype;
  a public.voiceup_supporter_accounts%rowtype;
  sp public.voiceup_scan_supporters%rowtype;
  v_enabled boolean; v_points bigint; v_enabled_at timestamptz;
  v_signed_at timestamptz; v_key text; v_balance bigint; v_lifetime bigint;
begin
  select * into g from public.voiceup_paper_supporter_activation_grants where id = p_grant_id and status = 'claimed';
  select * into a from public.voiceup_supporter_accounts where id = p_account_id;
  if g.id is null or a.id is null or a.auth_user_id is distinct from g.claimed_by_user_id
     or a.workspace_id <> g.workspace_id or a.campaign_id <> g.campaign_id then
    return jsonb_build_object('applied', false, 'code', 'claim_not_verified');
  end if;
  select * into sp from public.voiceup_scan_supporters
   where supporter_id = g.supporter_id and workspace_id = g.workspace_id and campaign_id = g.campaign_id;
  if sp.supporter_id is null or sp.supporter_payload ->> 'status' <> 'verified'
     or coalesce(sp.supporter_payload ->> 'activatedAt','') = '' then
    return jsonb_build_object('applied', false, 'code', 'participation_not_verified');
  end if;
  begin v_signed_at := coalesce(nullif(sp.supporter_payload ->> 'signedAt','')::timestamptz, sp.created_at);
  exception when others then v_signed_at := sp.created_at; end;

  v_key := 'verified_signing:' || public.voiceup_gp_sha256_hex(
    jsonb_build_array(g.workspace_id, g.campaign_id, 'paper-participation', g.supporter_id)::text);
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
  if exists (select 1 from public.voiceup_gp_ledger where workspace_id = g.workspace_id and campaign_id = g.campaign_id and event_key = v_key) then
    return jsonb_build_object('applied', false, 'code', 'already_awarded');
  end if;
  -- One participation reward per account: an earlier online signing for the same wallet is never rewarded twice.
  if exists (select 1 from public.voiceup_gp_ledger where workspace_id = a.workspace_id and campaign_id = a.campaign_id
             and supporter_id = a.supporter_id and event_kind = 'verified_signing') then
    return jsonb_build_object('applied', false, 'code', 'already_awarded_for_account');
  end if;

  select enabled, verified_signing_points, awards_enabled_at into v_enabled, v_points, v_enabled_at
  from public.voiceup_gp_campaign_configuration where workspace_id = g.workspace_id and campaign_id = g.campaign_id for share;
  if not found or v_enabled is distinct from true or v_points is null or v_points <= 0 or v_enabled_at is null then
    return jsonb_build_object('applied', false, 'code', 'awarding_disabled');
  end if;
  if v_signed_at < v_enabled_at then
    return jsonb_build_object('applied', false, 'code', 'signing_before_reward_activation');
  end if;

  insert into public.voiceup_gp_wallets(workspace_id, campaign_id, supporter_id)
  values (a.workspace_id, a.campaign_id, a.supporter_id) on conflict do nothing;
  select balance, lifetime_valid into v_balance, v_lifetime from public.voiceup_gp_wallets
   where workspace_id = a.workspace_id and campaign_id = a.campaign_id and supporter_id = a.supporter_id for update;
  if v_balance > 9223372036854775807 - v_points or v_lifetime > 9223372036854775807 - v_points then
    return jsonb_build_object('applied', false, 'code', 'balance_overflow');
  end if;
  insert into public.voiceup_gp_ledger(workspace_id, campaign_id, supporter_id, event_key, event_kind, points, reference_key, metadata)
  values (a.workspace_id, a.campaign_id, a.supporter_id, v_key, 'verified_signing', v_points,
          'paper:' || public.voiceup_gp_sha256_hex(g.supporter_id),
          jsonb_build_object('signingCompletedAt', v_signed_at, 'source', 'paper'));
  update public.voiceup_gp_wallets set balance = balance + v_points, lifetime_valid = lifetime_valid + v_points, updated_at = now()
   where workspace_id = a.workspace_id and campaign_id = a.campaign_id and supporter_id = a.supporter_id;
  return jsonb_build_object('applied', true, 'points', v_points);
end $$;
revoke all on function public.voiceup_fc_paper_award_gaupoints_v1(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.voiceup_fc_paper_record_event(text,text,text,text,text,text) from public, anon, authenticated, service_role;

-- 5. Certificate engine: the existing issuer, extended with a paper-provenance eligibility branch.
create or replace function public.voiceup_issue_owned_participation_certificate(
  p_account_id uuid,
  p_language text default 'en'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_account public.voiceup_supporter_accounts%rowtype;
  v_setting public.voiceup_campaign_certificate_settings%rowtype;
  v_workspace_data jsonb;
  v_signer jsonb;
  v_signer_count bigint;
  v_campaign jsonb;
  v_campaign_count bigint;
  v_participation_date date;
  v_certificate public.voiceup_participation_certificates%rowtype;
  v_created boolean := false;
  v_language text := case when p_language in ('en', 'hi', 'or') then p_language else 'en' end;
  v_online_ok boolean;
  v_paper public.voiceup_scan_supporters%rowtype;
  v_paper_name text;
begin
  if v_actor is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;
  select account.* into v_account
  from public.voiceup_supporter_accounts account
  where account.id = p_account_id and account.auth_user_id = v_actor;
  if not found then
    raise exception using errcode = '42501', message = 'voiceup:certificate_not_authorized';
  end if;

  select setting.* into v_setting
  from public.voiceup_campaign_certificate_settings setting
  where setting.workspace_id = v_account.workspace_id
    and setting.campaign_id = v_account.campaign_id;
  if not found or not v_setting.certificates_enabled or v_setting.artwork_url is null then
    raise exception using errcode = '55000', message = 'voiceup:certificate_not_available';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    v_account.workspace_id || '|certificate|' || v_account.campaign_id || '|' || v_account.supporter_id, 0
  ));
  select certificate.* into v_certificate
  from public.voiceup_participation_certificates certificate
  where certificate.workspace_id = v_account.workspace_id
    and certificate.campaign_id = v_account.campaign_id
    and certificate.supporter_id = v_account.supporter_id;

  if not found then
    select workspace.data into v_workspace_data
    from public.voiceup_workspaces workspace
    where workspace.id = v_account.workspace_id;
    if not found then
      raise exception using errcode = '55000', message = 'voiceup:certificate_not_available';
    end if;

    select count(*), (jsonb_agg(signer) -> 0)
      into v_signer_count, v_signer
    from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer
    where signer ->> 'campaignId' = v_account.campaign_id
      and signer ->> 'id' = v_account.supporter_id;
    select count(*), (jsonb_agg(campaign) -> 0)
      into v_campaign_count, v_campaign
    from jsonb_array_elements(coalesce(v_workspace_data -> 'campaigns', '[]'::jsonb)) campaign
    where campaign ->> 'id' = v_account.campaign_id;

    v_online_ok := v_signer_count = 1 and v_campaign_count = 1
      and coalesce(v_signer ->> 'status', '') = 'verified'
      and (
        coalesce(v_signer ->> 'supportSubmittedAt', '') <> ''
        or coalesce(v_signer ->> 'signedAt', '') <> ''
      );
    if v_online_ok then
      begin
        v_participation_date := coalesce(
          nullif(v_signer ->> 'supportSubmittedAt', '')::timestamptz,
          nullif(v_signer ->> 'signedAt', '')::timestamptz
        )::date;
      exception when others then
        raise exception using errcode = '55000', message = 'voiceup:certificate_participation_ineligible';
      end;
    else
      -- Paper participation (same engine, same tables): the account must carry verified paper-claim provenance
      -- and the approved scan supporter must be activated and verified. Nothing is inferred.
      if v_account.paper_activation_grant_id is null or v_campaign_count <> 1 then
        raise exception using errcode = '55000', message = 'voiceup:certificate_participation_ineligible';
      end if;
      select sp.* into v_paper
      from public.voiceup_scan_supporters sp
      join public.voiceup_paper_supporter_activation_grants g on g.supporter_id = sp.supporter_id
      where g.id = v_account.paper_activation_grant_id
        and g.status = 'claimed' and g.claimed_by_user_id = v_account.auth_user_id
        and sp.workspace_id = v_account.workspace_id and sp.campaign_id = v_account.campaign_id
        and sp.supporter_id = v_account.supporter_id
        and sp.supporter_payload ->> 'status' = 'verified'
        and coalesce(sp.supporter_payload ->> 'activatedAt', '') <> '';
      if not found then
        raise exception using errcode = '55000', message = 'voiceup:certificate_participation_ineligible';
      end if;
      begin
        v_participation_date := coalesce(nullif(v_paper.supporter_payload ->> 'signedAt', '')::timestamptz, v_paper.created_at)::date;
      exception when others then
        v_participation_date := v_paper.created_at::date;
      end;
      v_paper_name := coalesce(
        nullif(btrim(v_paper.supporter_payload ->> 'name'), ''),
        nullif(btrim(v_paper.raw_fields ->> 'name'), ''),
        nullif(btrim(v_paper.normalized_name), '')
      );
    end if;

    insert into public.voiceup_participation_certificates (
      certificate_id, workspace_id, campaign_id, campaign_slug, campaign_name,
      supporter_account_id, supporter_id, supporter_display_name, participation_date,
      language, configuration_version, verification_reference
    ) values (
      'VUC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)),
      v_account.workspace_id, v_account.campaign_id, v_setting.campaign_slug,
      coalesce(nullif(btrim(v_campaign ->> 'title'), ''), 'VoiceUp Campaign'),
      v_account.id, v_account.supporter_id,
      coalesce(v_paper_name, nullif(btrim(v_signer ->> 'name'), ''), 'VoiceUp Supporter'),
      v_participation_date, v_language, v_setting.configuration_version,
      encode(gen_random_bytes(32), 'hex')
    ) returning * into v_certificate;
    v_created := true;
  end if;

  insert into public.voiceup_certificate_audit (
    workspace_id, campaign_id, certificate_record_id, actor_id, event_type, outcome, metadata
  ) values (
    v_certificate.workspace_id, v_certificate.campaign_id, v_certificate.id, v_actor,
    case when v_created then 'certificate_issued' else 'certificate_issue_replayed' end,
    case when v_created then 'issued' else 'existing_returned' end,
    jsonb_build_object('configurationVersion', v_certificate.configuration_version)
  );

  return (
    select jsonb_build_object(
      'id', certificate.id,
      'certificateId', certificate.certificate_id,
      'campaignId', certificate.campaign_id,
      'campaignSlug', certificate.campaign_slug,
      'campaignName', certificate.campaign_name,
      'supporterDisplayName', certificate.supporter_display_name,
      'participationDate', certificate.participation_date,
      'issuedAt', certificate.issued_at,
      'status', certificate.status,
      'language', certificate.language,
      'configurationVersion', certificate.configuration_version,
      'verificationReference', certificate.verification_reference,
      'verificationPath', '/certificates/verify/' || certificate.certificate_id || '?ref=' || certificate.verification_reference,
      'artwork', jsonb_build_object(
        'url', template.artwork_url,
        'storagePath', template.artwork_storage_path,
        'sha256', template.artwork_sha256,
        'mimeType', template.artwork_mime_type,
        'width', template.artwork_width,
        'height', template.artwork_height
      ),
      'wording', template.wording,
      'issuer', template.issuer,
      'placement', template.placement,
      'revokedAt', certificate.revoked_at,
      'revocationReason', certificate.revocation_reason
    )
    from public.voiceup_participation_certificates certificate
    join public.voiceup_campaign_certificate_templates template
      on template.workspace_id = certificate.workspace_id
     and template.campaign_id = certificate.campaign_id
     and template.configuration_version = certificate.configuration_version
    where certificate.id = v_certificate.id
  );
end;
$$;

-- 6. Orchestrator: account (only if the user has none for the campaign) -> GauPoints -> certificate.
--    Each step is isolated, recorded and retryable; a failure never undoes or blocks the activation claim.
create or replace function public.voiceup_fc_paper_apply_rewards_v1(p_grant_id uuid)
returns jsonb language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  g public.voiceup_paper_supporter_activation_grants%rowtype;
  a public.voiceup_supporter_accounts%rowtype;
  v_res jsonb; v_lang text; v_code text;
begin
  select * into g from public.voiceup_paper_supporter_activation_grants where id = p_grant_id and status = 'claimed';
  if g.id is null or g.claimed_by_user_id is null then return jsonb_build_object('applied', false, 'code', 'grant_not_claimed'); end if;
  perform pg_advisory_xact_lock(hashtextextended(g.workspace_id || '|paper-rewards|' || g.campaign_id || '|' || g.claimed_by_user_id::text, 0));

  -- account: reuse any existing account of this user for the campaign (never a duplicate)
  select * into a from public.voiceup_supporter_accounts
   where workspace_id = g.workspace_id and campaign_id = g.campaign_id and auth_user_id = g.claimed_by_user_id
   order by claimed_at limit 1;
  if found then
    perform public.voiceup_fc_paper_record_event(g.workspace_id, g.campaign_id, g.supporter_id, 'account', 'already_done', 'existing_account_reused');
  else
    begin
      insert into public.voiceup_supporter_accounts(auth_user_id, workspace_id, campaign_id, supporter_id, paper_activation_grant_id)
      values (g.claimed_by_user_id, g.workspace_id, g.campaign_id, g.supporter_id, g.id) returning * into a;
      perform public.voiceup_fc_paper_record_event(g.workspace_id, g.campaign_id, g.supporter_id, 'account', 'applied', 'paper_provenance');
    exception when others then
      perform public.voiceup_fc_paper_record_event(g.workspace_id, g.campaign_id, g.supporter_id, 'account', 'failed', sqlerrm);
      return jsonb_build_object('applied', false, 'code', 'account_unavailable');
    end;
  end if;

  begin
    v_res := public.voiceup_fc_paper_award_gaupoints_v1(g.id, a.id);
    v_code := coalesce(v_res ->> 'code', 'awarded');
    perform public.voiceup_fc_paper_record_event(g.workspace_id, g.campaign_id, g.supporter_id, 'gaupoints',
      case when (v_res ->> 'applied')::boolean then 'applied'
           when v_code in ('already_awarded','already_awarded_for_account') then 'already_done'
           else 'not_eligible' end, v_code);
  exception when others then
    perform public.voiceup_fc_paper_record_event(g.workspace_id, g.campaign_id, g.supporter_id, 'gaupoints', 'failed', sqlerrm);
  end;

  begin
    v_lang := 'en';
    perform public.voiceup_issue_owned_participation_certificate(a.id, v_lang);
    perform public.voiceup_fc_paper_record_event(g.workspace_id, g.campaign_id, g.supporter_id, 'certificate', 'applied', 'issued_or_existing');
  exception when others then
    perform public.voiceup_fc_paper_record_event(g.workspace_id, g.campaign_id, g.supporter_id, 'certificate',
      case when sqlerrm in ('voiceup:certificate_not_available','voiceup:authentication_required') then 'not_eligible' else 'failed' end, sqlerrm);
  end;
  return jsonb_build_object('applied', true);
end $$;
revoke all on function public.voiceup_fc_paper_apply_rewards_v1(uuid) from public, anon, authenticated, service_role;

create or replace function public.voiceup_fc_paper_claim_rewards_trigger()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'claimed' and old.status is distinct from 'claimed' then
    begin
      perform public.voiceup_fc_paper_apply_rewards_v1(new.id);
    exception when others then
      perform public.voiceup_fc_paper_record_event(new.workspace_id, new.campaign_id, new.supporter_id, 'account', 'failed', sqlerrm);
    end;
  end if;
  return new;
end $$;
revoke all on function public.voiceup_fc_paper_claim_rewards_trigger() from public, anon, authenticated, service_role;
drop trigger if exists voiceup_fc_paper_claim_rewards on public.voiceup_paper_supporter_activation_grants;
create trigger voiceup_fc_paper_claim_rewards
  after update of status on public.voiceup_paper_supporter_activation_grants
  for each row execute function public.voiceup_fc_paper_claim_rewards_trigger();

-- 7. Retry paths. Participant: re-run for own claimed paper grants (e.g. certificates enabled after activation).
create or replace function public.voiceup_fc_paper_ensure_my_rewards_v1()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; n integer := 0;
begin
  if auth.uid() is null then raise exception using errcode = '28000', message = 'voiceup:authentication_required'; end if;
  for r in select id from public.voiceup_paper_supporter_activation_grants
           where claimed_by_user_id = auth.uid() and status = 'claimed' loop
    perform public.voiceup_fc_paper_apply_rewards_v1(r.id); n := n + 1;
  end loop;
  return jsonb_build_object('processed', n);
end $$;
revoke all on function public.voiceup_fc_paper_ensure_my_rewards_v1() from public, anon;
grant execute on function public.voiceup_fc_paper_ensure_my_rewards_v1() to authenticated;

-- Operator/service: re-run only the points step for outcomes that can change (e.g. awards enabled later).
create or replace function public.voiceup_fc_process_paper_rewards_v1(p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_res jsonb; v_done integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if p_limit < 1 or p_limit > 200 then raise exception 'voiceup:invalid_limit'; end if;
  for r in
    select g.id as grant_id, a.id as account_id, e.workspace_id, e.campaign_id, e.supporter_id
    from public.voiceup_fc_paper_reward_events e
    join public.voiceup_paper_supporter_activation_grants g
      on g.workspace_id = e.workspace_id and g.campaign_id = e.campaign_id and g.supporter_id = e.supporter_id and g.status = 'claimed'
    join public.voiceup_supporter_accounts a
      on a.workspace_id = g.workspace_id and a.campaign_id = g.campaign_id and a.auth_user_id = g.claimed_by_user_id
    where e.kind = 'gaupoints' and e.status in ('failed','not_eligible')
    order by e.updated_at limit p_limit for update of e skip locked
  loop
    v_res := public.voiceup_fc_paper_award_gaupoints_v1(r.grant_id, r.account_id);
    perform public.voiceup_fc_paper_record_event(r.workspace_id, r.campaign_id, r.supporter_id, 'gaupoints',
      case when (v_res ->> 'applied')::boolean then 'applied'
           when v_res ->> 'code' in ('already_awarded','already_awarded_for_account') then 'already_done' else 'not_eligible' end,
      coalesce(v_res ->> 'code','awarded'));
    v_done := v_done + 1;
  end loop;
  return jsonb_build_object('processed', v_done);
end $$;
revoke all on function public.voiceup_fc_process_paper_rewards_v1(integer) from public, anon, authenticated;
grant execute on function public.voiceup_fc_process_paper_rewards_v1(integer) to service_role;
-- (outer transaction) COMMIT removed

DO $pp$
DECLARE bad text[] := '{}'; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['voiceup_fc_paper_apply_rewards_v1','voiceup_fc_paper_award_gaupoints_v1','voiceup_fc_paper_record_event','voiceup_fc_paper_claim_rewards_trigger','voiceup_guard_supporter_account_claim'] LOOP
    IF (SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace, unnest(ARRAY['anon','authenticated','service_role']) r WHERE n.nspname='public' AND p.proname=f) THEN
      bad := bad || ('client-callable internal function ' || f); END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'public.voiceup_fc_paper_ensure_my_rewards_v1()', 'EXECUTE') OR has_function_privilege('anon', 'public.voiceup_fc_paper_ensure_my_rewards_v1()', 'EXECUTE') THEN bad := bad || 'ensure grant wrong'::text; END IF;
  IF NOT has_function_privilege('service_role', 'public.voiceup_fc_process_paper_rewards_v1(integer)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.voiceup_fc_process_paper_rewards_v1(integer)', 'EXECUTE') THEN bad := bad || 'process grant wrong'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='voiceup_fc_paper_claim_rewards' AND NOT tgisinternal) THEN bad := bad || 'claim rewards trigger missing'::text; END IF;
  IF (SELECT is_nullable FROM information_schema.columns WHERE table_name='voiceup_supporter_accounts' AND column_name='claim_grant_id' AND table_schema='public') <> 'YES' THEN bad := bad || 'claim_grant_id still required'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.voiceup_supporter_accounts WHERE claim_grant_id IS NULL AND paper_activation_grant_id IS NULL) THEN bad := bad || 'account without provenance'::text; END IF;
  IF array_length(bad,1) > 0 THEN RAISE EXCEPTION 'PAPER REWARDS POST-CHECK FAIL: %', bad; END IF;
  RAISE NOTICE 'PAPER REWARDS POST-CHECKS PASS';
END $pp$;
ROLLBACK;
SELECT 'PAPER REWARDS VERIFICATION PASSED - nothing kept' AS result;
