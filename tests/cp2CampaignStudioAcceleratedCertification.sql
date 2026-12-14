\set ON_ERROR_STOP on
-- A synthetic tenant and location dataset exercise real CP2 functions and the canonical validator.
-- Run only after the CP2 bootstrap and the A through D migrations in a disposable database.
grant usage on schema cert to service_role;
grant execute on all functions in schema cert to service_role;

insert into location.datasets(id,authority,source_dataset,dataset_version,effective_date,checksum,status)
values ('20000000-0000-4000-8000-000000000001','cp2-fixture','cp2-fixture','1',current_date,'fixture','active');
insert into location.dataset_releases(scope_key,geographic_scope,authority,source_dataset,dataset_id)
values ('cp2-fixture','cp2-fixture','cp2-fixture','cp2-fixture','20000000-0000-4000-8000-000000000001');
insert into location.nodes(dataset_id,node_id,official_code,level,entity_kind,display_name,display_name_normalized)
values
 ('20000000-0000-4000-8000-000000000001','state','01','state','state','Fixture state','fixture state'),
 ('20000000-0000-4000-8000-000000000001','other-state','02','state','state','Other state','other state'),
 ('20000000-0000-4000-8000-000000000001','district','03','district','district','Fixture district','fixture district');
insert into location.source_artifacts(id,dataset_id,source_uri,filename,checksum)
values ('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',
 'urn:cp2:fixture','fixture.csv','fixture');
insert into location.relationships(dataset_id,child_node_id,parent_node_id,relationship_type,source_artifact_id,source_evidence)
values ('20000000-0000-4000-8000-000000000001','district','state','administrative_parent','20000000-0000-4000-8000-000000000002','{}');
insert into location.lineage(dataset_id,descendant_node_id,ancestor_node_id,depth)
values ('20000000-0000-4000-8000-000000000001','district','state',1);
create function cert.location_fixture(p_node text,p_parents jsonb default '[]') returns jsonb
language sql stable as $$
select jsonb_build_object('schemaVersion','voiceup.location-reference/v1','verificationState','canonical_verified',
 'authority','cp2-fixture','sourceDataset','cp2-fixture','datasetVersion','1','canonicalNodeId',node_id,
 'officialCode',official_code,'level',level,'entityKind',entity_kind,'labelSnapshot',display_name,
 'parents',p_parents,'lineageSnapshot',p_parents,'validation','{}'::jsonb)
from location.nodes where dataset_id='20000000-0000-4000-8000-000000000001' and node_id=p_node;
$$;
select cert.location_fixture('state') as jurisdiction, cert.location_fixture('other-state') as other_jurisdiction,
 cert.location_fixture('district','[{"canonicalNodeId":"state","officialCode":"01","labelSnapshot":"Fixture state","level":"state","entityKind":"state"}]') as district \gset
select cert.assert(public.voiceup_cp2_jurisdiction_covers(:'jurisdiction',:'district')
 and not public.voiceup_cp2_jurisdiction_covers(:'other_jurisdiction',:'district')
 and not public.voiceup_cp2_jurisdiction_covers(:'jurisdiction',jsonb_set(:'district','{lineageSnapshot}','[]')),
 'canonical ancestry rejects unrelated or forged lineage');
update public.voiceup_workspaces set data=jsonb_set(jsonb_set(data,'{campaigns,0,locationReference}',:'district'),
 '{organization,plan}','"Growth"') where id='w-od';

set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false) as actor \gset
select public.voiceup_campaign_studio_editor_state('w-od','odisha') as state \gset
select public.voiceup_campaign_studio_editor_save('w-od','odisha',(:'state'::jsonb#>>'{revisions,0,id}')::uuid,
 :'state'::jsonb->>'currentChecksum',(:'state'::jsonb->'current') ||
 '{"qrLabel":"QR fixture","donationCaption":"Contribution fixture","localizedContent":{"hi":{"title":"अभियान"},"or":{"title":"ଅଭିଯାନ"}}}') as draft \gset
select (:'draft'::jsonb#>>'{revisions,0,id}') as revision, (:'draft'::jsonb#>>'{revisions,0,checksum}') as checksum \gset
select public.voiceup_campaign_studio_editor_preview('w-od','odisha',:'revision',:'checksum') as preview \gset
select cert.assert(:'preview'::jsonb#>>'{campaign,localizedContent,or,title}'='ଅଭିଯାନ'
 and :'preview'::jsonb#>>'{campaign,qrLabel}'='QR fixture','v3 render DTO contains translated copy and QR text');
select cert.denied(format('select public.voiceup_campaign_studio_editor_save(%L,%L,%L,%L,%L)',
 'w-od','odisha',:'revision',:'state'::jsonb->>'currentChecksum',
 (:'state'::jsonb->'current') || '{"localizedContent":{"fr":{"title":"unexpected"}}}'),
 '22023','unsupported locale is rejected by server');
select public.voiceup_campaign_studio_editor_publish('w-od','odisha',:'revision',:'checksum') as published \gset
select cert.assert(:'published'::jsonb#>>'{current,donationCaption}'='Contribution fixture',
 'publication stores v3 contribution caption');

select (public.voiceup_cp2_list_delegations('w-od','odisha')->0->>'id') as assignment \gset
select cert.denied(format('select public.voiceup_cp2_update_delegation(%L,%L,%L,null,true,%L,false)',
 'w-od','odisha',:'assignment',:'other_jurisdiction'),'22023','administrator cannot delegate an unrelated jurisdiction');
select public.voiceup_cp2_update_delegation('w-od','odisha',:'assignment',now()+interval '1 hour',true,:'jurisdiction',false);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false) as actor \gset
select cert.assert(public.voiceup_campaign_studio_editor_state('w-od','odisha') is not null,'in-bounds delegated editor sees assigned campaign');
select cert.denied($q$select public.voiceup_campaign_studio_editor_state('w-od','other')$q$,'42501','adjacent campaign denied');
select cert.denied($q$select public.voiceup_cp2_list_delegations('w-od','odisha')$q$,'42501','delegated editor cannot manage its assignment');
select cert.denied($q$select public.voiceup_cp2_lifecycle_state('w-od','odisha')$q$,'42501','delegated editor cannot pause campaign');
reset role;
update public.workspace_resource_members set cp2_expires_at=now()-interval '1 minute' where id=:'assignment';
set role authenticated;
select cert.denied($q$select public.voiceup_campaign_studio_editor_state('w-od','odisha')$q$,'42501','expired assignment denied');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false) as actor \gset
select public.voiceup_cp2_update_delegation('w-od','odisha',:'assignment',null,false,null,true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false) as actor \gset
select cert.denied($q$select public.voiceup_campaign_studio_editor_state('w-od','odisha')$q$,'42501','revoked assignment denied');
select cert.denied($q$select * from public.voiceup_cp2_audit$q$,'42501','authenticated cannot directly read tenant audit table');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false) as actor \gset
select cert.denied($q$select public.voiceup_cp2_set_feature_policy('w-od','odisha','sms',true,'fixture_provider')$q$,
 '42501','workspace admin cannot set application policy');
select cert.denied($q$select public.voiceup_cp2_features('w-national','national')$q$,'42501','foreign feature policy view denied');
select cert.denied($q$select public.voiceup_cp2_record_feature_usage('w-od','odisha','sms','fixture_provider','denied',1)$q$,
 '42501','authenticated cannot meter usage');
reset role;
update public.voiceup_workspace_members set role='platform_owner' where workspace_id='w-od' and user_id=:'actor';
set role authenticated;
select public.voiceup_cp2_set_feature_policy('w-od','odisha','sms',true,'fixture_provider');
reset role;
update public.voiceup_workspace_members set role='workspace_admin' where workspace_id='w-od' and user_id=:'actor';
set role authenticated;
select now()-interval '1 minute' as window_start, now()+interval '1 day' as window_end \gset
select public.voiceup_cp2_set_feature_allocation('w-od','odisha','sms',:'window_start',:'window_end',2);
select cert.denied($q$select public.voiceup_cp2_set_feature_allocation('w-od','odisha','sms',now(),now()+interval '1 hour',20)$q$,
 '22023','overlapping quota windows rejected');
reset role;
set role service_role;
select public.voiceup_cp2_record_feature_usage('w-od','odisha','sms','fixture_provider','first',1) as receipt \gset
select public.voiceup_cp2_record_feature_usage('w-od','odisha','sms','fixture_provider','first',1) as replay \gset
select cert.assert(:'receipt'::jsonb->'receiptId'=:'replay'::jsonb->'receiptId' and :'receipt'::jsonb->'remaining'='1',
 'retry returns same receipt without charging again');
select cert.denied($q$select public.voiceup_cp2_record_feature_usage('w-od','odisha','sms','fixture_provider','first',2)$q$,
 '22023','retry cannot change units');
select cert.denied($q$select public.voiceup_cp2_record_feature_usage('w-od','odisha','sms','fixture_provider','over',2)$q$,
 '42501','usage cannot exceed the allocation');
select cert.denied($q$select public.voiceup_cp2_record_feature_usage('w-od','odisha','sms','another_provider','other-provider',1)$q$,
 '42501','usage cannot switch providers');
reset role;

select data->'signers' as retained_signers,data->'benefits' as retained_benefits from public.voiceup_workspaces where id='w-od' \gset
set role authenticated;
select public.voiceup_cp2_lifecycle_state('w-od','odisha')->>'token' as old_token \gset
select public.voiceup_cp2_transition_lifecycle('w-od','odisha','pause',:'old_token') as paused \gset
select cert.assert(:'paused'::jsonb->>'status'='Paused','pause writes canonical campaign state');
select cert.denied(format('select public.voiceup_cp2_transition_lifecycle(%L,%L,%L,%L)','w-od','odisha','resume',:'old_token'),
 '40001','pause invalidates an older lifecycle token');
reset role;
set role service_role;
select cert.denied($q$select public.voiceup_cp2_record_feature_usage('w-od','odisha','sms','fixture_provider','during-pause',1)$q$,
 '42501','paused campaign cannot meter new usage');
reset role;
set role authenticated;
select public.voiceup_cp2_transition_lifecycle('w-od','odisha','resume',:'paused'::jsonb->>'token') as resumed \gset
select cert.assert(:'resumed'::jsonb->>'status'='Published','valid campaign resumes through canonical state');
reset role;
select cert.assert((select data->'signers'=:'retained_signers'::jsonb and data->'benefits'=:'retained_benefits'::jsonb
 from public.voiceup_workspaces where id='w-od'),'lifecycle transitions preserve all supporter and benefit JSON');

select public.voiceup_commit_workspace_state_v2('w-expired',null,'{}',
 '{"organization":{"id":"org-expired","subscriptionStatus":"Active","plan":"Growth"},"campaigns":[{"id":"expired","slug":"expired-fixture","status":"Paused","title":"Expired fixture","endDate":"2000-01-01","screenOtpEnabled":true}],"signers":[]}',
 '[]',true) is not null as seeded \gset
insert into public.voiceup_workspace_members(workspace_id,user_id,role,active)
values ('w-expired','10000000-0000-4000-8000-000000000001','workspace_admin',true);
set role authenticated;
select public.voiceup_cp2_lifecycle_state('w-expired','expired')->>'token' as expired_token \gset
select cert.denied(format('select public.voiceup_cp2_transition_lifecycle(%L,%L,%L,%L)','w-expired','expired','resume',:'expired_token'),
 '22023','expired or invalid validity prevents reactivation');
reset role;
select cert.assert(not exists(select 1 from public.voiceup_public_campaign_index where campaign_id='expired'),
 'expired paused campaign stays outside public projection');


set role authenticated;
select cert.assert(public.voiceup_campaign_studio_editor_state('w-od','odisha')->>'campaignStatus'='Published',
 'editor refresh returns the canonical resumed status');
reset role;


select public.voiceup_commit_workspace_state_v2('w-expired-published',null,'{}',
 '{"organization":{"id":"org-expired-published","subscriptionStatus":"Active","plan":"Growth","enabledFeatureKeys":["sms"]},"campaigns":[{"id":"expired-published","slug":"expired-published-fixture","status":"Published","title":"Expired fixture","endDate":"2000-01-01","screenOtpEnabled":true}],"signers":[]}',
 '[]',true) is not null as seeded \gset
insert into public.voiceup_workspace_members(workspace_id,user_id,role,active)
values ('w-expired-published','10000000-0000-4000-8000-000000000001','workspace_admin',true);
set role authenticated;
select public.voiceup_cp2_set_feature_allocation('w-expired-published','expired-published','sms',now()-interval '1 minute',now()+interval '1 day',2);
reset role;
set role service_role;
select cert.denied($q$select public.voiceup_cp2_record_feature_usage('w-expired-published','expired-published','sms','fixture_provider','expired-usage',1)$q$,
 '42501','expired published campaign cannot record new paid usage');
reset role;
