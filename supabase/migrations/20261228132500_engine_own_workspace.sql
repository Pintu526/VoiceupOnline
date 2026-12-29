-- A customer gets a workspace of their own from Engine, without starting a campaign.
-- Until now only the campaign start made workspaces, and it always published a campaign with it.
--   * The workspace is made by the existing public.voiceup_commit_workspace_state_v2, the function that every other workspace goes through.
--     It has no campaign, and its campaign plan is not running, so it gives no campaign rights.
--   * One per person, always the same one; asking twice or at the same moment gives the same workspace.
--   * Only for a signed-in person with a confirmed e-mail or phone and an active VoiceUp account. The person becomes its administrator.
--   * Its name is not that of the workspace the campaign start makes, so starting a campaign later works as it does today.
--   * One free Engine trial per person and per workspace, whichever workspaces the person administers and however often it is asked.
--     A further business waits for VoiceUp to activate it, as a second one in the same workspace always did.
--   * An administrator whose access was switched off can no longer start a business in that workspace.
-- No existing workspace, member, business or trial is changed.
begin;

do $$ begin
  if to_regprocedure('public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text)') is null then
    raise exception 'public.voiceup_commit_workspace_state_v2 is missing';
  end if;
  if to_regprocedure('public.voiceup_has_confirmed_login_identifier(uuid)') is null then raise exception 'public.voiceup_has_confirmed_login_identifier is missing'; end if;
end $$;

create function engine.own_workspace_id(p_user uuid) returns text language sql immutable set search_path = pg_catalog as $$
  select 'workspace-engine-' || left(encode(sha256(convert_to('voiceup-engine:' || p_user::text, 'UTF8')), 'hex'), 32)
$$;

create function public.voiceup_engine_start_workspace(p_name text) returns jsonb language plpgsql security definer set search_path = pg_catalog, public, engine as $$
declare v_actor uuid := auth.uid(); v_id text; v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_email text;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if engine.actor_account(v_actor) is null then perform engine.fail('422', 'actor_account_required'); end if;
  if not public.voiceup_has_confirmed_login_identifier(v_actor) then perform engine.fail('403', 'contact_not_confirmed'); end if;
  v_id := engine.own_workspace_id(v_actor);
  perform pg_advisory_xact_lock(hashtextextended('engine.workspace:' || v_id, 0));
  if exists (select 1 from public.voiceup_workspaces where id = v_id) then
    -- Someone whose access was taken away does not get it back by asking again.
    if not exists (select 1 from public.voiceup_workspace_members where workspace_id = v_id and user_id = v_actor and active and role = 'workspace_admin') then
      perform engine.fail('403', 'workspace_access_removed');
    end if;
    return jsonb_build_object('workspaceId', v_id, 'created', false);
  end if;
  if char_length(v_name) not between 2 and 80 or v_name ~ '[<>[:cntrl:]]' then perform engine.fail('400', 'invalid_workspace_name'); end if;
  v_email := coalesce(engine.my_verified_email(), '');
  perform public.voiceup_commit_workspace_state_v2(v_id, null, '{}'::jsonb, jsonb_build_object(
    'campaigns', '[]'::jsonb, 'signers', '[]'::jsonb, 'authorities', '[]'::jsonb, 'scanItems', '[]'::jsonb, 'auditLogs', '[]'::jsonb, 'locationOverrides', '{}'::jsonb,
    'locationDeletions', '{"state": [], "district": [], "block": [], "panchayat": []}'::jsonb,
    'organization', jsonb_build_object('id', 'org-' || substr(v_id, 11), 'name', v_name, 'plan', 'Free Trial', 'subscriptionStatus', 'Suspended', 'trialEndsAt', '',
      'monthlySignatureLimit', 0, 'monthlyScanLimit', 0, 'monthlyMessageLimit', 0, 'bonusSignatureCredits', 0, 'bonusScanCredits', 0, 'bonusMessageCredits', 0,
      'customBranding', false, 'customDomain', '', 'ownerEmail', v_email, 'billingEmail', v_email, 'seats', 1, 'paymentReference', '', 'billingCadence', 'monthly',
      'enabledFeatureKeys', '[]'::jsonb, 'prepaidWalletEnabled', false, 'signatureWalletBalanceInr', 0)),
    '[]'::jsonb, true, v_actor, 'engine_workspace');
  -- Older databases have a required e-mail column in this table, newer ones have none.
  if exists (select 1 from pg_attribute where attrelid = 'public.voiceup_workspace_members'::regclass and attname = 'email' and not attisdropped) then
    execute 'insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, email) values ($1, $2, ''workspace_admin'', true, $3)' using v_id, v_actor, v_email;
  else
    insert into public.voiceup_workspace_members (workspace_id, user_id, role, active) values (v_id, v_actor, 'workspace_admin', true);
  end if;
  perform engine.audit(null, null, v_actor, 'workspace.started', v_id, '{}'::jsonb);
  return jsonb_build_object('workspaceId', v_id, 'created', true);
end $$;

-- Membership that was switched off gives nothing. (The function asked only for the role.)
create or replace function engine.actor_is_workspace_admin(p_user uuid, p_workspace_id text) returns boolean language sql stable
set search_path = pg_catalog, public as $$
  select exists (select 1 from public.voiceup_workspace_members m where m.user_id = p_user
                 and m.workspace_id = p_workspace_id and m.role in ('platform_owner', 'workspace_admin') and m.active)
$$;

-- One trial per person and per workspace. The lock on the person puts requests from several workspaces in a row.
do $$
declare v text := pg_get_functiondef('public.voiceup_engine_saas_create_business(jsonb,text)'::regprocedure); e record;
begin
  for e in select * from (values
    ('  select * into b from engine.saas_business where workspace_id = v_workspace and creation_key = p_idempotency_key;',
     '  perform pg_advisory_xact_lock(hashtextextended(''engine.saas-trial:'' || v_actor::text, 0));' || chr(10) || '  select * into b from engine.saas_business where workspace_id = v_workspace and creation_key = p_idempotency_key;'),
    ('not exists (select 1 from engine.saas_business x where x.workspace_id = v_workspace)',
     'not exists (select 1 from engine.saas_business x where x.workspace_id = v_workspace or x.created_by = v_actor)')) x(a, b)
  loop
    if (length(v) - length(replace(v, e.a, ''))) <> length(e.a) then raise exception 'voiceup_engine_saas_create_business is not the expected version'; end if;
    v := replace(v, e.a, e.b);
  end loop;
  execute v;
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['engine.own_workspace_id(uuid)', 'public.voiceup_engine_start_workspace(text)'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
  grant execute on function public.voiceup_engine_start_workspace(text) to authenticated;
end $$;
notify pgrst, 'reload schema';
commit;
