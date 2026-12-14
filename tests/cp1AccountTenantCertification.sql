-- Run after the CP1 migration in a disposable, network-isolated database.
begin;

do $guard$
begin
  if current_database() !~ '^voiceup_cert_cp1_[0-9a-f]{12}$' or inet_server_addr() is not null then
    raise exception 'CP1 tenant fixture requires its isolated scratch database';
  end if;
end;
$guard$;

create temp table cp1_tenant_cases (
  label text primary key, actor uuid, workspace_id text, campaign_id text, ownership_id uuid
);
grant select on cp1_tenant_cases to authenticated;

create function pg_temp.cp1_assert(ok boolean, scenario text) returns void
language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'CP1 failed: %', scenario; end if;
  raise notice 'PASS: %', scenario;
end;
$$;

do $setup$
declare
  mobile_actor uuid := gen_random_uuid();
  email_actor uuid := gen_random_uuid();
  email_login text := email_actor::text || '@example.invalid';
  tag text := 'cp1-tenant-' || replace(gen_random_uuid()::text, '-', '');
  item record;
  workspace text;
  campaign text;
  slug text;
  config jsonb;
  receipt jsonb;
  owner_link uuid;
begin
  insert into auth.users(id, aud, role, email, phone, email_confirmed_at, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  values (mobile_actor, 'authenticated', 'authenticated', null, '919000157432', null, now(), '{}', '{}'),
         (email_actor, 'authenticated', 'authenticated', email_login, null, now(), null, '{}', '{}');

  for item in select * from (values
    ('a', mobile_actor, '9000157432', null::text),
    ('b', mobile_actor, '09000157432', null::text),
    ('c', email_actor, '9000157433', email_login)
  ) cases(label, actor, phone, email) loop
    workspace := tag || '-w-' || item.label;
    campaign := tag || '-c-' || item.label;
    slug := tag || '-' || item.label;
    config := jsonb_build_object('id',campaign,'slug',slug,'status','Published','title','CP1 tenant fixture',
      'screenOtpEnabled',false,'smsOtpEnabled',false,'requiredFields',jsonb_build_array('name','phone'));

    insert into public.voiceup_workspaces(id,data) values(workspace,jsonb_build_object(
      'organization',jsonb_build_object('id',tag || '-org-' || item.label,'subscriptionStatus','Active'),
      'campaigns',jsonb_build_array(config),'signers','[]'::jsonb));
    insert into public.voiceup_public_campaign_index(workspace_id,campaign_id,slug,status,campaign)
    values(workspace,campaign,slug,'Published',config) on conflict do nothing;

    perform set_config('request.jwt.claim.role','service_role',true);
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    receipt := public.mutate_voiceup_public_participation_direct(workspace,campaign,slug,item.phone,
      tag || '-sign-' || item.label, jsonb_build_object(
        'profile',jsonb_strip_nulls(jsonb_build_object('name','Synthetic participant','email',item.email)),
        'consents',jsonb_build_object('campaignSupport',jsonb_build_object('granted',true,'version','1'))
      ),'{}',false,null,false,null);

    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',item.actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',item.actor)::text,true);
    perform public.voiceup_claim_supporter_account(receipt #>> '{supporterAccountClaimGrant,token}');
    select o.id into strict owner_link from public.voiceup_supporter_accounts o
    where o.workspace_id = workspace and o.campaign_id = campaign and o.auth_user_id = item.actor;
    insert into cp1_tenant_cases values(item.label,item.actor,workspace,campaign,owner_link);
  end loop;
end;
$setup$;

set local role authenticated;

do $rls$
declare
  item record;
  expected_count integer;
  ownerships jsonb;
  manifest jsonb;
  dashboard jsonb;
  denied_id uuid;
begin
  for item in select distinct actor from cp1_tenant_cases loop
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',item.actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',item.actor)::text,true);
    select count(*) into expected_count from cp1_tenant_cases where actor = item.actor;

    perform pg_temp.cp1_assert((select count(*) = 1 from public.voiceup_accounts)
      and (select count(*) = expected_count from public.voiceup_account_supporter_links)
      and (select count(*) = expected_count from public.voiceup_supporter_accounts),
      'authenticated role can read only its own permanent account and supporter mappings');

    manifest := public.voiceup_get_access_manifest();
    ownerships := manifest -> 'supporterOwnerships';
    perform pg_temp.cp1_assert(jsonb_array_length(ownerships) = expected_count
      and (manifest #>> '{user,permanentAccountId}')::uuid = (select account_id from public.voiceup_accounts)
      and not exists (select 1 from jsonb_array_elements(ownerships) e
        where not exists (select 1 from cp1_tenant_cases c where c.actor = item.actor and
          c.workspace_id = e ->> 'workspaceId' and c.campaign_id = e ->> 'campaignId')),
      'access manifest preserves one permanent account, including across workspaces');

    select public.voiceup_read_owned_supporter_dashboard(ownership_id) into dashboard
    from cp1_tenant_cases where actor = item.actor order by label limit 1;
    perform pg_temp.cp1_assert((dashboard #>> '{account,accountId}')::uuid in
      (select ownership_id from cp1_tenant_cases where actor = item.actor),
      'confirmed phone-only and email-only users can each open their own dashboard');

    select ownership_id into denied_id from cp1_tenant_cases where actor <> item.actor order by label limit 1;
    begin
      perform public.voiceup_read_owned_supporter_dashboard(denied_id);
      raise exception 'Cross-tenant dashboard access was accepted';
    exception when insufficient_privilege then
      perform pg_temp.cp1_assert(sqlerrm = 'voiceup:supporter_dashboard_not_authorized',
        'another user cannot read a known dashboard ID in another workspace');
    end;
  end loop;
end;
$rls$;

reset role;
rollback;
