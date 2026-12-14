-- Disposable CP1 database only. Exercises the actual forward migrations.
create function public.cp1_integrated_assert(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'CP1 integrated failure: %',label; end if; raise notice 'PASS: %',label; end $$;

do $test$
declare referrer uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); ref_account uuid;
  invitation jsonb; reservation jsonb; retry_invitation jsonb; retry_reservation jsonb; dependent uuid:=gen_random_uuid(); dependent_account uuid;
  token text; secret text; alias text; participation uuid; rejected_participation uuid;
  workspace text:='cp1-integrated-workspace'; campaign text:='cp1-integrated-campaign'; rejected_campaign text:='cp1-integrated-rejected';
  sms_campaign text:='cp1-integrated-sms'; base jsonb; denied boolean;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values
    (referrer,'referrer@example.invalid',clock_timestamp(),'{}'),
    (outsider,'outsider@example.invalid',clock_timestamp(),'{}');
  select account_id into strict ref_account from public.voiceup_accounts where auth_user_id=referrer;

  perform set_config('request.jwt.claim.role','service_role',false);
  invitation:=public.voiceup_issue_dependent_invitation(referrer);
  token:=invitation->>'invitationToken';
  perform public.cp1_integrated_assert(token ~ '^dep_inv_[a-f0-9]{64}$','referrer receives a short-lived opaque invitation');
  retry_invitation:=public.voiceup_issue_dependent_invitation(referrer);
  retry_reservation:=public.voiceup_reserve_dependent_provisioning(retry_invitation->>'invitationToken','retry.safe');
  perform public.voiceup_cancel_dependent_provisioning((retry_reservation->>'reservationId')::uuid);
  retry_reservation:=public.voiceup_reserve_dependent_provisioning(retry_invitation->>'invitationToken','retry.safe');
  perform public.cp1_integrated_assert(retry_reservation->>'chosenId'='retry.safe','failed Auth creation makes the same invitation and chosen ID safely retryable');
  perform public.voiceup_cancel_dependent_provisioning((retry_reservation->>'reservationId')::uuid);
  reservation:=public.voiceup_reserve_dependent_provisioning(token,'Child.Safe');
  secret:=reservation->>'reservationSecret'; alias:=reservation->>'internalEmail'; dependent_account:=(reservation->>'accountId')::uuid;
  perform public.cp1_integrated_assert(alias=('d-'||dependent_account::text||'@cp1-auth.internal.invalid')
    and reservation->>'chosenId'='child.safe','reservation binds collision-safe alias, permanent Account ID and chosen ID');

  denied:=false;
  begin
    insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
    values(gen_random_uuid(),'d-'||gen_random_uuid()::text||'@cp1-auth.internal.invalid',clock_timestamp(),
      '{"voiceup_dependent_principal":true,"voiceup_internal_principal":true}');
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'direct native internal signup without an exact reservation is denied');

  insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values(dependent,alias,clock_timestamp(),jsonb_build_object(
    'voiceup_dependent_principal',true,'voiceup_internal_principal',true,
    'voiceup_account_id',dependent_account,'voiceup_dependent_reservation_id',reservation->>'reservationId',
    'voiceup_dependent_reservation_secret',secret));
  insert into auth.identities(user_id,provider,provider_id) values(dependent,'email',alias);
  perform public.cp1_integrated_assert((select status='suspended' and referrer_account_id=ref_account
      and referrer_approval_status='pending' and referrer_association_permanent
      from public.voiceup_accounts where account_id=dependent_account)
    and not exists(select 1 from public.voiceup_account_identifiers where account_id=dependent_account and identifier_kind in ('email','phone'))
    and (select not(raw_app_meta_data ? 'voiceup_dependent_reservation_secret') from auth.users where id=dependent),
    'provisioning consumes the secret, stores no personal contact, and suspends pending activation');
  perform public.cp1_integrated_assert(public.voiceup_get_dependent_provisioning_result(
      (reservation->>'reservationId')::uuid,secret)->>'accountId'=dependent_account::text,
    'ambiguous Auth responses recover the consumed reservation without creating a second principal');

  denied:=false;
  begin update auth.users set phone='919999999999' where id=dependent;
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'dependent native contact linking is denied');
  denied:=false;
  begin update auth.users set encrypted_password='native-password-change' where id=dependent;
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'dependent native password change and unresolved recovery are denied');
  denied:=false;
  begin update auth.identities set provider_id='other@example.invalid' where user_id=dependent;
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'dependent Auth identity reassignment is denied');

  perform set_config('request.jwt.claim.role','authenticated',false); perform set_config('request.jwt.claim.sub',outsider::text,false);
  denied:=false; begin perform public.voiceup_decide_dependent_activation(dependent_account,'approved');
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'unrelated account cannot approve activation');
  perform set_config('request.jwt.claim.sub',referrer::text,false);
  perform public.cp1_integrated_assert(public.voiceup_decide_dependent_activation(dependent_account,'approved')='approved','authorized referrer activates dependent');
  perform set_config('request.jwt.claim.role','service_role',false);
  perform public.cp1_integrated_assert(public.voiceup_resolve_account_password_login(dependent_account)->>'passwordMode'='dependent_peppered'
    and public.voiceup_resolve_account_password_login(dependent_account)->>'value'=alias,
    'approved Account ID resolves only to the internal keyed-provider password path');

  base:=jsonb_build_object('status','Published','title','Dependent direct fixture','screenOtpEnabled',false,'smsOtpEnabled',false,
    'consentText','I support this campaign','requiredFields','["name"]'::jsonb,'goal',10,'maxSignersAllowed',10);
  insert into public.voiceup_workspaces(id,data) values(workspace,jsonb_build_object('signers','[]'::jsonb,'auditLogs','[]'::jsonb));
  insert into public.voiceup_campaign_identity_registry(campaign_id,normalized_slug,workspace_id,organization_id) values
    (campaign,'cp1-integrated',workspace,'org'),(rejected_campaign,'cp1-integrated-rejected',workspace,'org'),
    (sms_campaign,'cp1-integrated-sms',workspace,'org');
  insert into public.voiceup_public_campaign_index(workspace_id,campaign_id,slug,status,campaign,metrics) values
    (workspace,campaign,'cp1-integrated','Published',base||jsonb_build_object('id',campaign,'slug','cp1-integrated'),'{}'),
    (workspace,rejected_campaign,'cp1-integrated-rejected','Published',base||jsonb_build_object('id',rejected_campaign,'slug','cp1-integrated-rejected'),'{}'),
    (workspace,sms_campaign,'cp1-integrated-sms','Published',base||jsonb_build_object('smsOtpEnabled',true,'id',sms_campaign,'slug','cp1-integrated-sms'),'{}');

  perform set_config('request.jwt.claim.role','authenticated',false); perform set_config('request.jwt.claim.sub',dependent::text,false);
  participation:=public.voiceup_submit_dependent_participation_v2(campaign,'cp1-integrated','I support this campaign',true,'{"name":"Dependent One"}');
  rejected_participation:=public.voiceup_submit_dependent_participation_v2(rejected_campaign,'cp1-integrated-rejected','I support this campaign',true,'{"name":"Dependent One"}');
  denied:=false; begin perform public.voiceup_submit_dependent_participation_v2(sms_campaign,'cp1-integrated-sms','I support this campaign',true,'{"name":"Dependent One"}');
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'dependent path cannot bypass campaign SMS verification');
  perform public.cp1_integrated_assert((select data->'signers'='[]'::jsonb from public.voiceup_workspaces where id=workspace)
    and (select decision='pending' and canonical_supporter_id is null from public.voiceup_dependent_participations where participation_id=participation),
    'pending participation is not a signature');

  perform set_config('request.jwt.claim.sub',referrer::text,false);
  perform public.cp1_integrated_assert(public.voiceup_decide_dependent_participation(rejected_participation,workspace,rejected_campaign,'rejected')='rejected'
    and (select data->'signers'='[]'::jsonb from public.voiceup_workspaces where id=workspace),
    'rejected participation is not counted');
  perform public.cp1_integrated_assert(public.voiceup_decide_dependent_participation(participation,workspace,campaign,'approved')='approved'
    and public.voiceup_decide_dependent_participation(participation,workspace,campaign,'approved')='approved','approval is atomic and exact replay is idempotent');
  perform public.cp1_integrated_assert((select jsonb_array_length(data->'signers')=1 from public.voiceup_workspaces where id=workspace)
    and (select (data#>'{signers,0}'->>'status')='verified' and (data#>'{signers,0}'->>'otpVerified')='false'
      and (data#>'{signers,0}'->>'phone')='' and (data#>'{signers,0}'->>'email')=''
      and (data#>'{signers,0}'->>'verificationMethod')='dependent_referrer_approval' from public.voiceup_workspaces where id=workspace)
    and (select count(*)=1 from public.voiceup_account_supporter_links l where l.account_id=dependent_account and l.campaign_id='cp1-integrated-campaign')
    and (select (i.metrics->>'verified')::integer=1 from public.voiceup_public_campaign_index i where i.campaign_id='cp1-integrated-campaign'),
    'approved participation creates one contact-free canonical verified signer, owner link and metric');
end;
$test$;

create function public.cp1_location_claim(p_node_id text) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'schemaVersion','voiceup.location-reference/v1','verificationState','canonical_verified',
    'canonicalNodeId',n.node_id,'officialCode',n.official_code,'labelSnapshot',n.display_name,
    'level',n.level,'entityKind',n.entity_kind,'authority',d.authority,
    'sourceDataset',d.source_dataset,'datasetVersion',d.dataset_version,
    'parents',coalesce((select jsonb_agg(jsonb_build_object(
      'canonicalNodeId',p.node_id,'officialCode',p.official_code,'labelSnapshot',p.display_name,
      'level',p.level,'entityKind',p.entity_kind) order by p.node_id)
      from location.relationships rel join location.nodes p on p.dataset_id=rel.dataset_id
        and p.node_id=rel.parent_node_id and p.active
      where rel.dataset_id=n.dataset_id and rel.child_node_id=n.node_id),'[]'::jsonb),
    'lineageSnapshot',coalesce((select jsonb_agg(jsonb_build_object(
      'canonicalNodeId',a.node_id,'officialCode',a.official_code,'labelSnapshot',a.display_name,
      'level',a.level,'entityKind',a.entity_kind) order by l.depth desc,a.node_id)
      from location.lineage l join location.nodes a on a.dataset_id=l.dataset_id
        and a.node_id=l.ancestor_node_id and a.active
      where l.dataset_id=n.dataset_id and l.descendant_node_id=n.node_id),'[]'::jsonb),
    'validation',jsonb_build_object('validatedAt','2026-12-09T00:00:00.000Z','validatorVersion','browser-claim/v1'))
  from location.nodes n join location.datasets d on d.id=n.dataset_id
  where n.node_id=p_node_id and n.active and d.status='active';
$$;

do $geography$
declare dataset uuid:=gen_random_uuid(); artifact uuid:=gen_random_uuid(); dependent uuid; referrer uuid;
  dependent_account uuid; workspace text:='cp1-integrated-workspace'; org_workspace text:='cp1-geo-org-workspace';
  drift_workspace text:='cp1-geo-drift-workspace'; geo_campaign text:='cp1-geo-campaign';
  org_campaign text:='cp1-geo-org-campaign'; drift_campaign text:='cp1-geo-drift-campaign';
  unrestricted_campaign text:='cp1-geo-unrestricted'; base jsonb; geo_base jsonb;
  odisha jsonb; khordha jsonb; delhi jsonb; new_delhi jsonb; participation uuid; retry uuid;
  org_participation uuid; drift_participation uuid; unrestricted_participation uuid;
  first_submitted timestamptz; denied boolean;
begin
  insert into location.datasets(id,authority,source_dataset,dataset_version,effective_date,checksum,status)
  values(dataset,'LGD','india-lgd','cp1-fix-07b-v1','2026-12-09','fixture','active');
  insert into location.source_artifacts(id,dataset_id,source_uri,filename,checksum)
  values(artifact,dataset,'fixture://cp1-fix-07b','fixture.json','fixture');
  insert into location.dataset_releases(scope_key,geographic_scope,authority,source_dataset,dataset_id,is_active)
  values('cp1-fix-07b','india','LGD','india-lgd',dataset,true);
  insert into location.nodes(dataset_id,node_id,official_code,level,entity_kind,display_name,display_name_normalized) values
    (dataset,'in','IN','country','country','India','india'),
    (dataset,'in:state:od','21','state','state','Odisha','odisha'),
    (dataset,'in:district:kh','386','district','district','Khordha','khordha'),
    (dataset,'in:state:dl','07','state','state','Delhi','delhi'),
    (dataset,'in:district:nd','094','district','district','New Delhi','new delhi');
  insert into location.relationships(dataset_id,child_node_id,parent_node_id,relationship_type,source_artifact_id,source_evidence) values
    (dataset,'in:state:od','in','official_containment',artifact,'{}'),
    (dataset,'in:district:kh','in:state:od','official_containment',artifact,'{}'),
    (dataset,'in:state:dl','in','official_containment',artifact,'{}'),
    (dataset,'in:district:nd','in:state:dl','official_containment',artifact,'{}');
  insert into location.lineage(dataset_id,descendant_node_id,ancestor_node_id,depth) values
    (dataset,'in:state:od','in',1),(dataset,'in:district:kh','in:state:od',1),(dataset,'in:district:kh','in',2),
    (dataset,'in:state:dl','in',1),(dataset,'in:district:nd','in:state:dl',1),(dataset,'in:district:nd','in',2);
  odisha:=public.cp1_location_claim('in:state:od'); khordha:=public.cp1_location_claim('in:district:kh');
  delhi:=public.cp1_location_claim('in:state:dl'); new_delhi:=public.cp1_location_claim('in:district:nd');
  perform public.cp1_integrated_assert(public.voiceup_validate_persisted_location_reference_v1(khordha)->>'labelSnapshot'='Khordha',
    'canonical geography fixture is rebuilt by the trusted validator');

  select a.auth_user_id,a.account_id into strict dependent,dependent_account
  from public.voiceup_accounts a join public.voiceup_account_identifiers i on i.account_id=a.account_id
  where i.identifier_kind='chosen_user_id' and i.normalized_value='child.safe';
  select r.auth_user_id into strict referrer from public.voiceup_accounts d
  join public.voiceup_accounts r on r.account_id=d.referrer_account_id where d.account_id=dependent_account;
  base:=jsonb_build_object('status','Published','title','FIX-07B fixture','screenOtpEnabled',false,'smsOtpEnabled',false,
    'consentText','I support this campaign','requiredFields','["name"]'::jsonb,'goal',20,'maxSignersAllowed',20,
    'geographyMode','india_detailed','campaignScope','local','signerLocationRestrictionLevel','none');
  geo_base:=base||jsonb_build_object('requiredFields','["name","state","district"]'::jsonb,
    'signerLocationRestrictionLevel','state','locationReference',odisha);
  update public.voiceup_workspaces set data=jsonb_set(data,'{signers}',
    coalesce(data->'signers','[]'::jsonb)||jsonb_build_array(jsonb_build_object(
      'id','legacy-unverified-geography','campaignId',geo_campaign,'status','verified','source','online',
      'state','Odisha','locationReference',jsonb_build_object('verificationState','unverified_custom'))))
  where id=workspace;
  insert into public.voiceup_workspaces(id,data) values
    (org_workspace,jsonb_build_object('signers','[]'::jsonb,'auditLogs','[]'::jsonb,'organization',jsonb_build_object(
      'locationGovernance',jsonb_build_object('lockLevel','state','state','Odisha','locationReference',odisha)))),
    (drift_workspace,jsonb_build_object('signers','[]'::jsonb,'auditLogs','[]'::jsonb,'organization',jsonb_build_object(
      'locationGovernance',jsonb_build_object('lockLevel','none'))));
  insert into public.voiceup_campaign_identity_registry(campaign_id,normalized_slug,workspace_id,organization_id) values
    (geo_campaign,'cp1-geo-campaign',workspace,'org'),
    (org_campaign,'cp1-geo-org-campaign',org_workspace,'org'),
    (drift_campaign,'cp1-geo-drift-campaign',drift_workspace,'org'),
    (unrestricted_campaign,'cp1-geo-unrestricted',workspace,'org');
  insert into public.voiceup_public_campaign_index(workspace_id,campaign_id,slug,status,campaign,metrics) values
    (workspace,geo_campaign,'cp1-geo-campaign','Published',geo_base||jsonb_build_object('id',geo_campaign,'slug','cp1-geo-campaign'),'{}'),
    (org_workspace,org_campaign,'cp1-geo-org-campaign','Published',base||jsonb_build_object('id',org_campaign,'slug','cp1-geo-org-campaign'),'{}'),
    (drift_workspace,drift_campaign,'cp1-geo-drift-campaign','Published',base||jsonb_build_object('id',drift_campaign,'slug','cp1-geo-drift-campaign'),'{}'),
    (workspace,unrestricted_campaign,'cp1-geo-unrestricted','Published',base||jsonb_build_object('id',unrestricted_campaign,'slug','cp1-geo-unrestricted'),'{}');

  perform set_config('request.jwt.claim.role','authenticated',false); perform set_config('request.jwt.claim.sub',dependent::text,false);
  denied:=false; begin perform public.voiceup_submit_dependent_participation_v3(geo_campaign,'cp1-geo-campaign',
    'I support this campaign',true,'{"name":"Forged"}',jsonb_set(khordha,'{labelSnapshot}','"Forged Khordha"'));
  exception when invalid_parameter_value then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'forged canonical geography is rejected');
  denied:=false; begin perform public.voiceup_submit_dependent_participation_v3(geo_campaign,'cp1-geo-campaign',
    'I support this campaign',true,'{"name":"Stale"}',jsonb_set(khordha,'{datasetVersion}','"stale-version"'));
  exception when invalid_parameter_value then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'stale canonical geography dataset is rejected');
  denied:=false; begin perform public.voiceup_submit_dependent_participation_v3(geo_campaign,'cp1-geo-campaign',
    'I support this campaign',true,'{"name":"Out of scope"}',new_delhi);
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'campaign geography rejects an out-of-scope canonical reference');
  denied:=false; begin perform public.voiceup_submit_dependent_participation_v3(geo_campaign,'cp1-geo-campaign',
    'I support this campaign',true,'{"name":"Free text","state":"Odisha"}',khordha);
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied,'dependent geography cannot be supplied as free text');

  participation:=public.voiceup_submit_dependent_participation_v3(geo_campaign,'cp1-geo-campaign',
    'I support this campaign',true,'{"name":"Canonical Child"}',khordha);
  select submitted_at into first_submitted from public.voiceup_dependent_participations where participation_id=participation;
  retry:=public.voiceup_submit_dependent_participation_v3(geo_campaign,'cp1-geo-campaign',
    'I support this campaign',true,'{"name":"Canonical Child"}',khordha);
  perform public.cp1_integrated_assert(retry=participation
    and (select submitted_at=first_submitted and profile->>'state'='Odisha' and profile->>'district'='Khordha'
      and location_reference#>>'{validation,validatorVersion}'='location-db-v1'
      from public.voiceup_dependent_participations where participation_id=participation),
    'valid canonical geography is projected server-side and exact retry is idempotent');

  org_participation:=public.voiceup_submit_dependent_participation_v3(org_campaign,'cp1-geo-org-campaign',
    'I support this campaign',true,'{"name":"Organization Scoped"}',khordha);
  drift_participation:=public.voiceup_submit_dependent_participation_v3(drift_campaign,'cp1-geo-drift-campaign',
    'I support this campaign',true,'{"name":"Policy Drift"}',khordha);
  unrestricted_participation:=public.voiceup_submit_dependent_participation_v3(unrestricted_campaign,'cp1-geo-unrestricted',
    'I support this campaign',true,'{"name":"Unrestricted"}',null);
  perform public.cp1_integrated_assert(unrestricted_participation is not null and (select location_reference is null
      from public.voiceup_dependent_participations where participation_id=unrestricted_participation),
    'unrestricted campaign remains functional without a geography reference');
  update public.voiceup_workspaces set data=jsonb_set(data,'{organization,locationGovernance}',jsonb_build_object(
    'lockLevel','state','state','Delhi','locationReference',delhi),true) where id=drift_workspace;

  perform set_config('request.jwt.claim.sub',referrer::text,false);
  denied:=false; begin perform public.voiceup_decide_dependent_participation(
    drift_participation,drift_workspace,drift_campaign,'approved');
  exception when insufficient_privilege then denied:=true; end;
  perform public.cp1_integrated_assert(denied and (select decision='pending' from public.voiceup_dependent_participations
      where participation_id=drift_participation)
    and (select data->'signers'='[]'::jsonb from public.voiceup_workspaces where id=drift_workspace),
    'organization policy change between submission and approval is enforced atomically');
  perform public.cp1_integrated_assert(public.voiceup_decide_dependent_participation(
      org_participation,org_workspace,org_campaign,'approved')='approved',
    'organization canonical geography policy is enforced at submission and approval');
  perform public.cp1_integrated_assert(public.voiceup_decide_dependent_participation(
      participation,workspace,geo_campaign,'approved')='approved'
    and public.voiceup_decide_dependent_participation(participation,workspace,geo_campaign,'approved')='approved',
    'campaign geography approval remains atomic and exact replay is idempotent');
  perform public.cp1_integrated_assert((select data#>>'{signers,0,locationReference,verificationState}'='canonical_verified'
      and data#>>'{signers,0,state}'='Odisha' and data#>>'{signers,0,district}'='Khordha'
      from public.voiceup_workspaces where id=workspace)
    and (select (metrics->>'activeGeographyCoverage')::integer=1 from public.voiceup_public_campaign_index
      where campaign_id=geo_campaign),
    'only trusted canonical geography contributes to signer geography and metrics');
end;
$geography$;
