begin;

create or replace function public.voiceup_has_confirmed_login_identifier(p_user_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $function$
  select exists (
    select 1 from auth.users users
    where users.id = p_user_id and users.deleted_at is null
      and (
        (users.email_confirmed_at is not null and nullif(btrim(users.email), '') is not null)
        or (users.phone_confirmed_at is not null and nullif(btrim(users.phone), '') is not null)
      )
  );
$function$;
revoke all on function public.voiceup_has_confirmed_login_identifier(uuid)
  from public, anon, authenticated;

do $account_access$
declare
  function_oid regprocedure;
  definition text;
  original_guard text;
  replacement_guard text := $guard$if not found or not public.voiceup_has_confirmed_login_identifier(v_actor_id) then$guard$;
begin
  function_oid := to_regprocedure('public.voiceup_get_access_manifest()');
  if function_oid is null then raise exception 'Package A requires the existing access manifest'; end if;
  definition := pg_get_functiondef(function_oid);
  original_guard := $guard$if not found or v_actor_email = '' or v_email_confirmed_at is null then$guard$;
  if (length(definition) - length(replace(definition, original_guard, ''))) <> length(original_guard) then
    raise exception 'Package A manifest confirmation guard changed; review before applying';
  end if;
  definition := replace(definition, original_guard, replacement_guard);
  original_guard := $guard$'user', jsonb_build_object('id', v_actor_id, 'email', v_actor_email),$guard$;
  if (length(definition) - length(replace(definition, original_guard, ''))) <> length(original_guard) then
    raise exception 'Package A manifest identity shape changed; review before applying';
  end if;
  definition := replace(definition, original_guard, $guard$
    'user', jsonb_build_object(
      'id', v_actor_id,
      'email', (select case when users.email_confirmed_at is not null then lower(btrim(users.email)) else '' end from auth.users users where users.id = v_actor_id),
      'phone', (select case when users.phone_confirmed_at is not null then public.voiceup_normalize_universal_identifier('phone', users.phone) end from auth.users users where users.id = v_actor_id),
      'permanentAccountId', (select account.account_id from public.voiceup_accounts account where account.auth_user_id = v_actor_id)
    ),$guard$);
  execute definition;

  function_oid := to_regprocedure('public.voiceup_read_owned_supporter_dashboard(uuid)');
  if function_oid is null then raise exception 'Package A requires the existing owner dashboard'; end if;
  definition := pg_get_functiondef(function_oid);
  original_guard := $guard$if not found or v_email_confirmed_at is null then$guard$;
  if (length(definition) - length(replace(definition, original_guard, ''))) <> length(original_guard) then
    raise exception 'Package A dashboard confirmation guard changed; review before applying';
  end if;
  execute replace(definition, original_guard, replacement_guard);
end;
$account_access$;

-- Bridge established ownership only. LEFT JOINs retain missing prerequisites so
-- they fail closed instead of silently omitting required historical links.
-- The registry, not mutable embedded campaign JSON, defines the canonical slug.
do $historical_ownership_bridge$
declare
  required_link record;
begin
  for required_link in
    select ownership.workspace_id, ownership.campaign_id, ownership.supporter_id,
      ownership.auth_user_id, ownership.claimed_at, account.account_id,
      registry.normalized_slug
    from public.voiceup_supporter_accounts ownership
    left join public.voiceup_accounts account
      on account.auth_user_id = ownership.auth_user_id
    left join public.voiceup_campaign_identity_registry registry
      on registry.workspace_id = ownership.workspace_id
      and registry.campaign_id = ownership.campaign_id
    order by ownership.workspace_id, ownership.campaign_id, ownership.supporter_id
  loop
    if required_link.account_id is null then
      raise exception 'Package A historical owner account missing; manual resolution required';
    end if;
    if required_link.normalized_slug is null then
      raise exception 'Package A historical campaign registry entry missing; manual resolution required';
    end if;

    insert into public.voiceup_account_supporter_links (
      account_id, workspace_id, campaign_id, supporter_id,
      historical_campaign_slug, linked_at, linked_by_auth_user_id
    ) values (
      required_link.account_id, required_link.workspace_id, required_link.campaign_id,
      required_link.supporter_id, required_link.normalized_slug, required_link.claimed_at,
      required_link.auth_user_id
    ) on conflict do nothing;

    -- Both unique keys must resolve to this exact established owner and signer.
    -- DO NOTHING preserves existing link IDs/timestamps; this assertion prevents
    -- it from hiding conflicting ownership, including concurrent insertions.
    if not exists (
      select 1 from public.voiceup_account_supporter_links link
      where link.account_id = required_link.account_id
        and link.workspace_id = required_link.workspace_id
        and link.campaign_id = required_link.campaign_id
        and link.supporter_id = required_link.supporter_id
        and link.historical_campaign_slug = required_link.normalized_slug
    ) then
      raise exception 'Package A historical owner conflict; manual resolution required';
    end if;
  end loop;
end;
$historical_ownership_bridge$;

notify pgrst, 'reload schema';
commit;
