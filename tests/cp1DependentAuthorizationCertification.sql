-- Run after the CP1 migrations in a disposable, network-isolated database.
begin;

do $guard$
begin
  if current_database() !~ '^voiceup_cert_cp1_[0-9a-f]{12}$' or inet_server_addr() is not null then
    raise exception 'CP1 dependent fixture requires its isolated scratch database';
  end if;
end;
$guard$;

create function pg_temp.cp1_assert(ok boolean, scenario text) returns void
language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'CP1 failed: %', scenario; end if;
  raise notice 'PASS: %', scenario;
end;
$$;

create function pg_temp.cp1_context(principal uuid, jwt_role text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',coalesce(principal::text,''),true);
  perform set_config('request.jwt.claim.role',jwt_role,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',principal,'role',jwt_role)::text,true);
end;
$$;

create function pg_temp.cp1_denied(statement text, scenario text) returns void
language plpgsql as $$
begin
  execute statement;
  raise exception 'CP1 unexpectedly allowed: %', scenario;
exception when insufficient_privilege then
  perform pg_temp.cp1_assert(sqlerrm like 'voiceup:%', scenario);
end;
$$;

do $fixture$
declare
  r uuid := gen_random_uuid(); d uuid := gen_random_uuid(); x uuid := gen_random_uuid();
  d2 uuid := gen_random_uuid();
  r_account uuid; d_account uuid; second_account uuid; participation uuid; second_participation uuid;
  slug text := 'cp1-dependent-' || replace(gen_random_uuid()::text,'-','');
  workspace text := slug || '-w'; campaign text := slug || '-a'; sms_campaign text := slug || '-b';
  third_campaign text := slug || '-c'; config jsonb; sms_config jsonb; third_config jsonb;
  denied_benefits jsonb := '{"promotion":false,"gauPoints":false,"certificate":false}';
begin
  insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
  values (r,'authenticated','authenticated',r::text || '@example.invalid',now(),'{}','{}'),
         (x,'authenticated','authenticated',x::text || '@example.invalid',now(),'{}','{}'),
         (d,'authenticated','authenticated',null,null,'{"voiceup_dependent_principal":true}','{}'),
         (d2,'authenticated','authenticated',null,null,'{"voiceup_dependent_principal":true}','{}');
  select account_id into strict r_account from public.voiceup_accounts where auth_user_id = r;

  perform pg_temp.cp1_assert(not has_function_privilege('authenticated','public.voiceup_prepare_dependent_account(uuid,text,uuid)','execute')
    and not has_table_privilege('authenticated','public.voiceup_dependent_participations','select')
    and not has_table_privilege('service_role','public.voiceup_dependent_participations','update')
    and not has_function_privilege('anon','public.voiceup_decide_dependent_activation(uuid,text)','execute'),
    'provisioning, decisions, and private consent data honor distinct grants');
  perform pg_temp.cp1_context(x,'authenticated');
  perform pg_temp.cp1_denied(format('select public.voiceup_prepare_dependent_account(%L,%L,%L)',d,'cp1-first',r_account),
    'registered public users cannot fake provider provisioning');
  perform pg_temp.cp1_context(null,'service_role');
  perform pg_temp.cp1_denied(format('select public.voiceup_prepare_dependent_account(%L,%L,%L)',x,'cp1-first',r_account),
    'existing verified contact account cannot be converted to a dependent');
  d_account := public.voiceup_prepare_dependent_account(d,'CP1-First',r_account);
  perform pg_temp.cp1_assert(d_account = public.voiceup_prepare_dependent_account(d,'cp1-first',r_account)
    and (select status = 'suspended' and referrer_approval_status = 'pending'
         and referrer_account_id = r_account from public.voiceup_accounts where account_id = d_account),
    'chosen identifier and referrer bind once, with pending access suspended');
  begin
    perform public.voiceup_prepare_dependent_account(d2,'cp1-first',r_account);
    raise exception 'Duplicate chosen identifier succeeded';
  exception when unique_violation then
    perform pg_temp.cp1_assert((select referrer_account_id is null from public.voiceup_accounts where auth_user_id = d2),
      'duplicate chosen identifier rolls back the second account reservation');
  end;
  second_account := public.voiceup_prepare_dependent_account(d2,'cp1-second',r_account);

  config := jsonb_build_object('id',campaign,'slug',slug,'status','Published','title','Direct dependent fixture',
    'screenOtpEnabled',false,'smsOtpEnabled',false,'consentText','Support this campaign','requiredFields','["name"]'::jsonb);
  sms_config := config || jsonb_build_object('id',sms_campaign,'slug',slug || '-sms','smsOtpEnabled',true);
  third_config := config || jsonb_build_object('id',third_campaign,'slug',slug || '-extra');
  insert into public.voiceup_workspaces(id,data) values(workspace,jsonb_build_object(
    'organization',jsonb_build_object('id',slug || '-org','subscriptionStatus','Active'),
    'campaigns',jsonb_build_array(config,sms_config,third_config),'signers','[]'::jsonb));
  insert into public.voiceup_campaign_identity_registry(campaign_id,normalized_slug,workspace_id,organization_id)
  values(campaign,slug,workspace,slug || '-org'),(sms_campaign,slug || '-sms',workspace,slug || '-org'),
    (third_campaign,slug || '-extra',workspace,slug || '-org') on conflict do nothing;
  insert into public.voiceup_public_campaign_index(workspace_id,campaign_id,slug,status,campaign)
  values(workspace,campaign,slug,'Published',config),(workspace,sms_campaign,slug || '-sms','Published',sms_config),
    (workspace,third_campaign,slug || '-extra','Published',third_config) on conflict do nothing;

  perform pg_temp.cp1_context(d,'authenticated');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_activation(%L,%L)', d_account,'approved'),
    'dependent cannot approve its own account');
  perform pg_temp.cp1_denied(format('select public.voiceup_submit_dependent_participation(%L,%L,%L,true)', workspace,campaign,'Support this campaign'),
    'pending dependent cannot participate');
  perform pg_temp.cp1_context(x,'authenticated');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_activation(%L,%L)', d_account,'approved'),
    'unrelated actor cannot decide activation');
  perform pg_temp.cp1_assert(public.voiceup_list_dependent_reviews(x) = '{"activations":[],"participations":[]}'::jsonb
    and public.voiceup_list_dependent_reviews(r) = '{"activations":[],"participations":[]}'::jsonb,
    'unrelated account cannot read either review queue');
  update public.voiceup_accounts set status='suspended' where account_id=r_account;
  perform pg_temp.cp1_context(r,'authenticated');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_activation(%L,%L)', d_account,'approved'),
    'inactive referrer cannot decide activation');
  update public.voiceup_accounts set status='active' where account_id=r_account;
  perform pg_temp.cp1_assert(jsonb_array_length(public.voiceup_list_dependent_reviews(r) -> 'activations') = 2
    and (public.voiceup_list_dependent_reviews(r) #> '{activations,0}') - 'accountId' - 'chosenId' = '{}'::jsonb,
    'referrer activation queue exposes only the decision ID and chosen account handle');
  perform pg_temp.cp1_assert(public.voiceup_decide_dependent_activation(d_account,'approved') = 'approved'
    and public.voiceup_decide_dependent_activation(d_account,'approved') = 'approved'
    and public.voiceup_decide_dependent_activation(second_account,'rejected') = 'rejected',
    'active referrer may approve or reject, and an exact activation retry is idempotent');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_activation(%L,%L)', second_account,'approved'),
    'a final activation decision cannot be reversed by a competing replay');
  perform pg_temp.cp1_denied(format('select public.voiceup_submit_dependent_participation(%L,%L,%L,true)', workspace,campaign,'Support this campaign'),
    'referrer cannot submit a dependent’s consent under the referrer principal');

  perform pg_temp.cp1_context(d,'authenticated');
  perform pg_temp.cp1_denied(format('select public.voiceup_submit_dependent_participation(%L,%L,%L,true)', workspace,sms_campaign,'Support this campaign'),
    'contact-free direct path does not bypass mandatory SMS verification');
  perform pg_temp.cp1_denied(format('select public.voiceup_submit_dependent_participation(%L,%L,%L,true)',workspace,campaign,'outdated copy'),
    'pending record requires the exact currently published consent');
  perform pg_temp.cp1_denied(format('select public.voiceup_submit_dependent_participation(%L,%L,%L,null)',workspace,campaign,'Support this campaign'),
    'missing consent fails closed');
  participation := public.voiceup_submit_dependent_participation(workspace,campaign,'Support this campaign',true);
  second_participation := public.voiceup_submit_dependent_participation(workspace,third_campaign,'Support this campaign',true);
  perform pg_temp.cp1_assert(participation = public.voiceup_submit_dependent_participation(workspace,campaign,'Support this campaign',true)
    and (select decision='pending' and consent_text='Support this campaign' from public.voiceup_dependent_participations
         where participation_id=participation)
    and public.voiceup_get_dependent_participation_eligibility(workspace,campaign) = denied_benefits,
    'dependent submits exactly one pending participation and receives no benefits');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_participation(%L,%L,%L,%L)',participation,workspace,campaign,'approved'),
    'dependent cannot approve its own participation');
  perform pg_temp.cp1_context(x,'authenticated');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_participation(%L,%L,%L,%L)',participation,workspace,campaign,'approved'),
    'unrelated actor cannot approve the participation');
  perform pg_temp.cp1_context(r,'authenticated');
  perform pg_temp.cp1_assert(jsonb_array_length(public.voiceup_list_dependent_reviews(r) -> 'participations') = 2
    and (public.voiceup_list_dependent_reviews(r) #> '{participations,0}') -
      array['id','chosenId','workspaceId','campaignId','campaignTitle'] = '{}'::jsonb,
    'referrer campaign queue omits consent, profile, native login and private account data');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_participation(%L,%L,%L,%L)',participation,'wrong-workspace',campaign,'approved'),
    'participation approval binds exact workspace');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_participation(%L,%L,%L,%L)',participation,workspace,third_campaign,'approved'),
    'participation approval binds exact campaign');
  perform pg_temp.cp1_assert(public.voiceup_decide_dependent_participation(participation,workspace,campaign,'approved') = 'approved'
    and public.voiceup_decide_dependent_participation(participation,workspace,campaign,'approved') = 'approved'
    and public.voiceup_decide_dependent_participation(second_participation,workspace,third_campaign,'rejected') = 'rejected',
    'referrer decides each participation once and exact retries are idempotent');
  perform pg_temp.cp1_assert(public.voiceup_list_dependent_reviews(r) = '{"activations":[],"participations":[]}'::jsonb,
    'completed decisions leave both pending queues');
  perform pg_temp.cp1_denied(format('select public.voiceup_decide_dependent_participation(%L,%L,%L,%L)',second_participation,workspace,third_campaign,'approved'),
    'the rejected participation cannot be approved by a later conflicting replay');

  update public.voiceup_accounts set profile_completion_status='complete', promotion_eligible=true,
    gaupoints_eligible=true, certificate_download_eligible=true where account_id=d_account;
  perform pg_temp.cp1_context(d,'authenticated');
  perform pg_temp.cp1_assert(public.voiceup_get_dependent_participation_eligibility(workspace,campaign) = denied_benefits
    and public.voiceup_get_dependent_participation_eligibility(workspace,third_campaign) = denied_benefits
    and (select data -> 'signers' = '[]'::jsonb from public.voiceup_workspaces where id=workspace),
    'approval alone does not create a counted signer or unlock configured benefits');

  -- Model the receipt of an eventual canonical writer independently of approval.
  -- The approval procedures above never create this owner link or signer.
  update public.voiceup_workspaces set data = jsonb_set(data, '{signers}', jsonb_build_array(jsonb_build_object(
    'id',slug || '-signer','campaignId',campaign,'status','verified','source','online')))
  where id=workspace;
  insert into public.voiceup_account_supporter_links(account_id,workspace_id,campaign_id,supporter_id,historical_campaign_slug,linked_by_auth_user_id)
  values(d_account,workspace,campaign,slug || '-signer',slug,d);
  perform pg_temp.cp1_assert(public.voiceup_get_dependent_participation_eligibility(workspace,campaign) =
    '{"promotion":true,"gauPoints":true,"certificate":true}'::jsonb,
    'eligibility requires the approved decision, profile, flags and exact canonical owner link');
  perform pg_temp.cp1_context(r,'authenticated');
  perform pg_temp.cp1_assert(public.voiceup_get_dependent_participation_eligibility(workspace,campaign) = denied_benefits,
    'referrer does not acquire the dependent’s benefits');
end;
$fixture$;

rollback;
