begin;

-- An email verified today does not prove control of an email recorded at the
-- time of an old signature. Keep all existing ownership mappings intact, but
-- fail closed until an independently authorised review contract is available.
create or replace function public.voiceup_guard_unverified_historical_grant()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if tg_op = 'INSERT' and new.claim_kind = 'historical_verified_email' then
    raise exception using errcode = '42501', message = 'voiceup:claim_review_required';
  end if;
  if tg_op = 'UPDATE' and old.claim_kind = 'historical_verified_email' then
    -- Allow revocation or an earlier expiry, but never token rotation,
    -- consumption, reclassification or un-revocation of old grants.
    if (to_jsonb(new) - 'revoked_at' - 'expires_at')
         is distinct from (to_jsonb(old) - 'revoked_at' - 'expires_at')
      or new.expires_at > old.expires_at
      or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
    then
      raise exception using errcode = '42501', message = 'voiceup:claim_review_required';
    end if;
  end if;
  if tg_op = 'UPDATE'
    and old.claim_kind <> 'historical_verified_email'
    and new.claim_kind = 'historical_verified_email' then
    raise exception using errcode = '42501', message = 'voiceup:claim_review_required';
  end if;
  return new;
end;
$function$;

drop trigger if exists voiceup_guard_unverified_historical_grant
  on public.voiceup_supporter_account_claim_grants;
create trigger voiceup_guard_unverified_historical_grant
  before insert or update on public.voiceup_supporter_account_claim_grants
  for each row execute function public.voiceup_guard_unverified_historical_grant();

-- Guard the canonical mapping itself, not just the historical RPC: older
-- historical tokens are also accepted by the generic fresh-claim RPC. The
-- row lock serialises the decision with any concurrent change to the grant.
create or replace function public.voiceup_guard_supporter_account_claim()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_kind text;
begin
  select claim_kind into v_kind
  from public.voiceup_supporter_account_claim_grants
  where id = new.claim_grant_id
  for share;
  if v_kind is distinct from 'fresh_signing' then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;
  return new;
end;
$function$;

drop trigger if exists voiceup_guard_supporter_account_claim
  on public.voiceup_supporter_accounts;
create trigger voiceup_guard_supporter_account_claim
  before insert or update of claim_grant_id on public.voiceup_supporter_accounts
  for each row execute function public.voiceup_guard_supporter_account_claim();

-- Preserve the authenticated owner's route. Every other result is identical,
-- including a new phone, another user's phone and an unowned historical row.
create or replace function public.voiceup_resolve_authenticated_supporter_routing(
  p_workspace_id text,
  p_campaign_id text,
  p_routing_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $function$
declare
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_precheck public.voiceup_supporter_routing_prechecks%rowtype;
  v_account public.voiceup_supporter_accounts%rowtype;
  v_outcome text := 'eligible_to_sign';
begin
  if v_actor_id is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;
  if not exists (
    select 1 from auth.users users
    where users.id = v_actor_id and users.deleted_at is null
      and nullif(btrim(coalesce(users.email, '')), '') is not null
      and users.email_confirmed_at is not null
  ) then
    raise exception using errcode = '28000', message = 'voiceup:verified_email_required';
  end if;
  if coalesce(p_routing_token, '') !~ '^vusr_[0-9a-f]{64}$' then
    raise exception using errcode = '28000', message = 'voiceup:routing_token_invalid';
  end if;

  select item.* into v_precheck
  from public.voiceup_supporter_routing_prechecks item
  where item.token_hash = encode(digest(p_routing_token, 'sha256'), 'hex')
    and item.workspace_id = p_workspace_id and item.campaign_id = p_campaign_id
  for update;
  if not found or v_precheck.expires_at <= v_now
    or (v_precheck.resolved_by is not null and v_precheck.resolved_by <> v_actor_id)
  then
    raise exception using errcode = '28000', message = 'voiceup:routing_token_invalid';
  end if;

  update public.voiceup_supporter_routing_prechecks
    set resolved_at = v_now, resolved_by = v_actor_id where id = v_precheck.id;

  select account.* into v_account
  from public.voiceup_supporter_accounts account
  where account.workspace_id = p_workspace_id
    and account.campaign_id = p_campaign_id
    and account.supporter_id = v_precheck.matched_supporter_id
    and account.auth_user_id = v_actor_id;
  if found then v_outcome := 'existing_participation'; end if;

  insert into public.voiceup_supporter_routing_audit
    (workspace_id, campaign_id, precheck_id, actor_id, event_type, outcome)
  values (p_workspace_id, p_campaign_id, v_precheck.id, v_actor_id, 'authenticated_resolution', v_outcome);
  if v_outcome = 'existing_participation' then
    return jsonb_build_object('ok', true, 'route', v_outcome, 'accountId', v_account.id);
  end if;
  return jsonb_build_object('ok', true, 'route', v_outcome);
end;
$function$;

-- Existing unverified historical tokens must not be redeemable, including by
-- callers using the older dedicated endpoint. Do not disclose why a token failed.
create or replace function public.voiceup_claim_historical_supporter_account(p_claim_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
begin
  raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
end;
$function$;

revoke all on function public.voiceup_guard_unverified_historical_grant() from public, anon, authenticated;
revoke all on function public.voiceup_guard_supporter_account_claim() from public, anon, authenticated;
revoke all on function public.voiceup_resolve_authenticated_supporter_routing(text, text, text) from public, anon, service_role;
grant execute on function public.voiceup_resolve_authenticated_supporter_routing(text, text, text) to authenticated;
revoke all on function public.voiceup_claim_historical_supporter_account(text) from public, anon, service_role;
grant execute on function public.voiceup_claim_historical_supporter_account(text) to authenticated;

comment on function public.voiceup_resolve_authenticated_supporter_routing(text, text, text) is
  'Returns a campaign-scoped participation only to its mapped owner; no email-only historical grants are issued.';
comment on function public.voiceup_claim_historical_supporter_account(text) is
  'Disabled pending an independently authorised, auditable historical-claim review contract.';

notify pgrst, 'reload schema';
commit;
