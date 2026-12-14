\set ON_ERROR_STOP on
set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set request.jwt.claim.role='authenticated';
update public.voiceup_workspaces set data=jsonb_set(data,'{organization,plan}','"Growth"') where id='w-od';
select cert.assert(public.voiceup_cp2_configuration_context('w-od','odisha')->>'slug'='odisha-fixture','configuration context is exact canonical campaign');
select cert.denied($q$select public.voiceup_cp2_configuration_context('w-national','national')$q$,'42501','foreign configuration context denied');
select public.voiceup_campaign_studio_editor_state('w-od','odisha') as original \gset
select cert.assert(public.voiceup_campaign_studio_validate_configuration((:'original'::jsonb->'current')||'{"heroImage":"https://example.invalid/image.png","objectives":"Objective"}'),'extended media and objectives validate');
select cert.assert(not public.voiceup_campaign_studio_validate_configuration((:'original'::jsonb->'current')||'{"heroImage":"javascript:alert(1)"}'),'unsafe media URL rejected');
select public.voiceup_campaign_studio_editor_save('w-od','odisha',null,:'original'::jsonb->>'currentChecksum',
 (:'original'::jsonb->'current')||'{"objectives":"Objective","heroImage":"https://example.invalid/image.png"}') as saved \gset
select cert.assert(:'saved'::jsonb#>>'{current,objectives}' is null and :'saved'::jsonb#>>'{revisions,0,configuration,objectives}'='Objective','saved extended draft does not alter running campaign');
select public.voiceup_campaign_studio_editor_publish('w-od','odisha',(:'saved'::jsonb#>>'{revisions,0,id}')::uuid,:'saved'::jsonb#>>'{revisions,0,checksum}') as published \gset
select cert.assert(:'published'::jsonb#>>'{current,objectives}'='Objective','extended configuration publishes atomically');
select cert.assert((select campaign->>'objectives'='Objective' and not campaign?'adminEmail' from public.voiceup_public_campaign_index where campaign_id='odisha'),'public projection exact with private fields excluded');
select public.voiceup_cp2_lifecycle_state('w-od','odisha') as lifecycle \gset
select public.voiceup_cp2_transition_lifecycle('w-od','odisha','pause',:'lifecycle'::jsonb->>'token') as paused \gset
select cert.assert(:'paused'::jsonb->>'availability'='paused','pause returns truthful availability');
select cert.denied($q$update public.voiceup_workspaces set data=jsonb_set(data,'{signers}',(data->'signers')||'[{"id":"blocked-signature","campaignId":"odisha","status":"verified","source":"online"}]') where id='w-od'$q$,'42501','direct canonical writer cannot add online participation while paused');
select cert.assert((select data#>>'{signers,0,ownerAccountId}'='owner-1' and data#>>'{benefits,0,earned}'='17' from public.voiceup_workspaces where id='w-od'),'lifecycle preserves historical ownership and earned benefits');
select public.voiceup_cp2_transition_lifecycle('w-od','odisha','resume',:'paused'::jsonb->>'token') as resumed \gset
select cert.denied($q$select public.voiceup_cp2_set_feature_allocation('w-od','odisha','sms',now(),now()+interval '1 day',100)$q$,'42501','customer admin cannot manufacture application allocations');
update public.voiceup_workspace_members set role='platform_owner' where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000001';
update public.voiceup_workspaces set data=jsonb_set(data,'{organization,enabledFeatureKeys}','["sms","communication_hub","public_signing"]') where id='w-od';
select public.voiceup_cp2_set_feature_policy('w-od','odisha','sms',true,'msg91');
select now() as start,now()+interval '1 day' as finish \gset
select public.voiceup_cp2_set_feature_allocation('w-od','odisha','sms',:'start',:'finish',3);
set request.jwt.claim.role='service_role';
select cert.denied($q$select public.voiceup_cp2_admit_feature('w-od','odisha','sms','msg91','request-1',1)$q$,'42501','unverified provider readiness blocks consumption');
select public.voiceup_cp2_register_feature_provider('sms','msg91',true);
select public.voiceup_cp2_admit_feature('w-od','odisha','sms','msg91','request-1',1) as usage \gset
select public.voiceup_cp2_admit_feature('w-od','odisha','sms','msg91','request-1',1) as replay \gset
select cert.assert(:'usage'::jsonb->>'receiptId'=:'replay'::jsonb->>'receiptId' and :'replay'::jsonb->'replay'='true','provider retry has one usage receipt');
select cert.denied($q$select public.voiceup_cp2_admit_feature('w-od','odisha','sms','msg91','request-1',2)$q$,'22023','changed replay quantity rejected');
select cert.denied($q$select public.voiceup_cp2_admit_feature('w-od','odisha','sms','msg91','request-2',3)$q$,'42501','quota exhausted before provider call');
set request.jwt.claim.role='authenticated';
select cert.assert(public.voiceup_cp2_features('w-od','odisha') is not null,'readable feature and commercial state');
select cert.assert(not has_function_privilege('authenticated','public.voiceup_cp2_admit_feature(text,text,text,text,text,bigint)','execute'),'clients cannot directly meter or bypass provider admission');
select cert.assert(public.voiceup_cp2_campaign_availability('{"status":"Published","endDate":"2000-01-01"}','{}',current_date)='expired','expired campaign never reports active');
select cert.assert(public.voiceup_cp2_campaign_availability('{"status":"Published","endDate":"12/31/2099"}','{}',current_date)='expired','ambiguous end dates fail closed');
select cert.assert(public.voiceup_cp2_campaign_availability('{"status":"Published","startDate":"12/01/2000"}','{}',current_date)='scheduled','ambiguous start dates fail closed');
select cert.assert(public.voiceup_cp2_campaign_availability('{"status":"Published"}','{"subscriptionStatus":"Cancelled"}',current_date)='suspended','cancelled subscription cannot accept new participation');
select cert.assert(public.voiceup_cp2_campaign_availability('{"status":"Published"}','{"subscriptionStatus":"Trial","trialEndsAt":"2000-01-01"}',current_date)='suspended','expired trial cannot accept new participation');

-- New drafts keep one permanent ID across retries, and cannot bypass plan or
-- subscription checks. Existing drafts remain recoverable after cancellation.
select public.voiceup_cp2_save_campaign_draft('w-od','{"id":"retry-draft","slug":"retry-draft","title":"Retry-safe draft","consentText":"Consent","screenOtpEnabled":false,"smsOtpEnabled":false}') as created \gset
select public.voiceup_cp2_save_campaign_draft('w-od',:'created'::jsonb) as retried \gset
select cert.assert(:'created'::jsonb=:'retried'::jsonb and (select count(*)=1 from public.voiceup_workspaces w,jsonb_array_elements(w.data->'campaigns') c where w.id='w-od' and c->>'id'='retry-draft'),'draft retry preserves exact permanent ID and one campaign');
select cert.denied($q$select public.voiceup_cp2_save_campaign_draft('w-od','{"id":"retry-draft","slug":"retry-draft","title":"Changed without expected state","consentText":"Consent"}')$q$,'40001','changed draft without expected state rejected');
select public.voiceup_cp2_save_campaign_draft('w-od',:'created'::jsonb||'{"title":"Updated draft"}',:'created'::jsonb) as edited \gset
select cert.assert(:'edited'::jsonb->>'title'='Updated draft','draft edit uses exact expected state');
select cert.denied($q$select public.voiceup_cp2_save_campaign_draft('w-od','{"id":"odisha","slug":"odisha-fixture","title":"Overwrite published","consentText":"Consent"}')$q$,'40001','draft route cannot overwrite published campaign');
update public.voiceup_workspaces set data=jsonb_set(data,'{organization,plan}','"Starter"') where id='w-od';
select cert.denied($q$select public.voiceup_cp2_save_campaign_draft('w-od','{"id":"over-limit","slug":"over-limit","title":"Limit bypass","consentText":"Consent"}')$q$,'42501','draft create enforces server campaign limit');
select cert.assert(public.voiceup_cp2_save_campaign_draft('w-od',:'edited'::jsonb)=:'edited'::jsonb,'existing draft retry survives reduced plan');
update public.voiceup_workspaces set data=jsonb_set(jsonb_set(data,'{organization,plan}','"Enterprise"'),'{organization,subscriptionStatus}','"Cancelled"') where id='w-od';
select cert.denied($q$select public.voiceup_cp2_save_campaign_draft('w-od','{"id":"inactive-create","slug":"inactive-create","title":"Inactive bypass","consentText":"Consent"}')$q$,'42501','inactive subscription cannot create campaign');
select cert.assert(public.voiceup_cp2_save_campaign_draft('w-od',:'edited'::jsonb)=:'edited'::jsonb,'existing draft retry survives cancelled subscription');
select cert.denied($q$select public.voiceup_cp2_save_campaign_draft('w-national','{"id":"foreign-create","slug":"foreign-create","title":"Tenant bypass","consentText":"Consent"}')$q$,'42501','foreign workspace draft creation denied');
select cert.location_fixture('district','[{"canonicalNodeId":"state","officialCode":"01","labelSnapshot":"Fixture state","level":"state","entityKind":"state"}]') as district \gset
select (public.voiceup_campaign_studio_editor_state('w-od','odisha')->'current') || jsonb_build_object('locationReference',:'district'::jsonb,'state','Fixture state','district','Fixture district','selectedAuthorityId','') as canonical_config \gset
select public.voiceup_cp2_validate_extended_scope('w-od','odisha',:'canonical_config'::jsonb);
select cert.denied(format('select public.voiceup_cp2_validate_extended_scope(%L,%L,%L)','w-od','odisha',:'canonical_config'::jsonb||'{"district":"Invented district"}'),'22023','canonical geography rejects mismatched labels');
select cert.denied(format('select public.voiceup_cp2_validate_extended_scope(%L,%L,%L)','w-od','odisha',:'canonical_config'::jsonb||'{"state":"Odisha"}'),'22023','changed canonical reference cannot inherit a mismatched legacy label');
select cert.denied(format('select public.voiceup_cp2_validate_extended_scope(%L,%L,%L)','w-od','odisha',jsonb_set(:'canonical_config'::jsonb,'{locationReference,canonicalNodeId}','"nonexistent"')),'22023','canonical geography rejects forged node');
insert into location.nodes(dataset_id,node_id,official_code,level,entity_kind,display_name,display_name_normalized) values
 ('20000000-0000-4000-8000-000000000001','gram','04','local_body','gram_panchayat','Fixture panchayat','fixture panchayat'),
 ('20000000-0000-4000-8000-000000000001','city','05','local_body','municipality','Fixture municipality','fixture municipality');
insert into location.relationships(dataset_id,child_node_id,parent_node_id,relationship_type,source_artifact_id,source_evidence)
 select '20000000-0000-4000-8000-000000000001',node,'district','administrative_parent','20000000-0000-4000-8000-000000000002','{}'::jsonb from unnest(array['gram','city']) node;
insert into location.lineage(dataset_id,descendant_node_id,ancestor_node_id,depth)
 select '20000000-0000-4000-8000-000000000001',node,parent,depth from unnest(array['gram','city']) node cross join (values('district',1),('state',2)) parents(parent,depth);
select '[{"canonicalNodeId":"state","officialCode":"01","labelSnapshot":"Fixture state","level":"state","entityKind":"state"},{"canonicalNodeId":"district","officialCode":"03","labelSnapshot":"Fixture district","level":"district","entityKind":"district"}]'::jsonb as ancestry \gset
select jsonb_set(cert.location_fixture('gram',:'ancestry'),'{parents}',jsonb_build_array(:'ancestry'::jsonb->1)) as gram \gset
select jsonb_set(cert.location_fixture('city',:'ancestry'),'{parents}',jsonb_build_array(:'ancestry'::jsonb->1)) as city \gset
select public.voiceup_cp2_validate_extended_scope('w-od','odisha',:'canonical_config'::jsonb||jsonb_build_object('locationReference',:'gram'::jsonb,'panchayat','Fixture panchayat'));
select cert.assert(true,'canonical gram panchayat uses existing local-body compatibility mapping');
select public.voiceup_cp2_validate_extended_scope('w-od','odisha',:'canonical_config'::jsonb||jsonb_build_object('locationReference',:'city'::jsonb,'block','Fixture municipality'));
select cert.assert(true,'canonical municipality uses existing block compatibility mapping');
select cert.denied(format('select public.voiceup_cp2_validate_extended_scope(%L,%L,%L)','w-od','odisha',:'canonical_config'::jsonb||jsonb_build_object('locationReference',:'gram'::jsonb,'panchayat','Invented panchayat')),'22023','local-body labels cannot be fabricated');
select public.voiceup_cp2_assign_existing_member('w-od','odisha','10000000-0000-4000-8000-000000000002') as existing_assignment \gset
select cert.assert(public.voiceup_cp2_assign_existing_member('w-od','odisha','10000000-0000-4000-8000-000000000002')=:'existing_assignment'::uuid,'delegation assignment retry preserves original association');
select cert.denied($q$select public.voiceup_cp2_assign_existing_member('w-od','odisha','10000000-0000-4000-8000-000000000001')$q$,'42501','assignment cannot manufacture target workspace role');
update public.workspace_resource_members set cp2_expires_at=now()-interval '1 second' where id=:'existing_assignment';
set request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
select cert.denied($q$select public.voiceup_campaign_studio_editor_state('w-od','odisha')$q$,'42501','expired delegate cannot use revision writer');
select cert.denied($q$update public.voiceup_workspaces set data=jsonb_set(data,'{campaigns,0,title}','"Expired delegate bypass"') where id='w-od'$q$,'42501','expired delegate cannot bypass through legacy configuration writer');
select cert.denied($q$select public.voiceup_cp2_assign_existing_member('w-od','other','10000000-0000-4000-8000-000000000002')$q$,'42501','campaign delegate cannot self-escalate');
