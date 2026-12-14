\set ON_ERROR_STOP on
select public.voiceup_commit_workspace_state_v2('w-new',null,'{}',$state$
{
  "organization":{"id":"org-new","subscriptionStatus":"Trial","plan":"Free Trial"},
  "campaigns":[{"id":"new-draft","slug":"new-draft-fixture","status":"Draft","title":"Draft title","consentText":"Initial consent","requiredFields":["name"],"goal":10,"adminEmail":"private@example.invalid","screenOtpEnabled":true}],
  "signers":[]
}
$state$,'[]',true) is not null as new_workspace_created \gset
select cert.assert(:'new_workspace_created' = 't' and exists(select 1 from public.voiceup_campaign_identity_registry
    where campaign_id='new-draft' and workspace_id='w-new'), 'new workspace and campaign reserve identity in one transaction');
insert into public.voiceup_workspace_members(workspace_id,user_id,role,active)
values ('w-new','10000000-0000-4000-8000-000000000001','workspace_admin',true);
insert into public.voiceup_workspace_members(workspace_id,user_id,role,active)
values ('w-new','10000000-0000-4000-8000-000000000002','campaign_admin',true);
insert into public.workspace_resource_members(workspace_id,user_id,application_key,resource_type,resource_id,role,active)
values ('w-new','10000000-0000-4000-8000-000000000002','voiceup','campaign','new-draft','campaign_admin',true);
select cert.assert(not exists(select 1 from public.voiceup_public_campaign_index where campaign_id='new-draft'), 'first draft remains outside public projection');

select cert.denied($query$update public.voiceup_workspaces
 set data=jsonb_set(data,'{campaigns,1,studioVerificationUsesCampaignFlags}','true') where id='w-od'$query$,
 '42501','legacy writer cannot adopt a verification override out of band');
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false) as actor \gset
select public.voiceup_campaign_studio_editor_state('w-new','new-draft') as state \gset
select cert.assert(:'state'::jsonb->'firstPublicationEligible'='true','workspace admin can start first publication');
select public.voiceup_campaign_studio_editor_save('w-new','new-draft',null,:'state'::jsonb->>'currentChecksum',
    (:'state'::jsonb->'current') || '{"title":"First publication","requiredFields":["phone","email"],"goal":150,"category":"Civic","startDate":"2026-12-01","endDate":"2099-12-01","thankYouMessage":"Thanks","socialShareText":"Share","participantUpdateMessage":"Latest update"}') as draft \gset
select (:'draft'::jsonb #>> '{revisions,0,id}') as revision, (:'draft'::jsonb #>> '{revisions,0,checksum}') as checksum \gset
select public.voiceup_campaign_studio_editor_preview('w-new','new-draft',:'revision',:'checksum') as preview \gset
select cert.assert(:'preview'::jsonb#>>'{campaign,title}'='First publication' and not (:'preview'::jsonb->'campaign' ? 'adminEmail')
  and :'preview'::jsonb#>'{campaign,requiredFields}'='["phone","email"]', 'saved preview uses public projection with extended config and redaction');
select cert.denied(format('select public.voiceup_campaign_studio_editor_preview(%L,%L,%L,null)','w-new','new-draft',:'revision'),
  '40001','preview validates expected server checksum');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false) as actor \gset
select cert.denied(format('select public.voiceup_campaign_studio_editor_publish(%L,%L,%L,%L)','w-new','new-draft',:'revision',:'checksum'),
  '42501','delegated campaign editor cannot first-publish');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false) as actor \gset
select public.voiceup_campaign_studio_editor_publish('w-new','new-draft',:'revision',:'checksum') as published \gset
select cert.assert(:'published'::jsonb->'published'='true' and :'published'::jsonb#>>'{current,goal}'='150','first publish uses canonical revision path');
reset role;
select cert.assert((select campaign=(:'preview'::jsonb->'campaign') and metrics=(:'preview'::jsonb->'metrics')
  from public.voiceup_public_campaign_index where campaign_id='new-draft'), 'saved preview public DTO matches resulting public campaign and metrics');
select cert.assert((select data #>> '{organization,trialEndsAt}' = to_char(current_date+1,'YYYY-MM-DD')
  from public.voiceup_workspaces where id='w-new'),'first publication starts the existing trial window');
select cert.denied($query$update public.voiceup_workspaces set data=jsonb_set(data,'{campaigns,0,requiredFields}','["phone","email","state"]')
   where id='w-new'$query$,'42501','legacy writer cannot extend managed participant fields');

set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false) as actor \gset
select public.voiceup_campaign_studio_editor_state('w-od','other') as legacy \gset
select cert.assert(:'legacy'::jsonb->'versionedVerification'='true','legacy versioned policy detected');
select public.voiceup_campaign_studio_editor_save('w-od','other',null,:'legacy'::jsonb->>'currentChecksum',
  (:'legacy'::jsonb->'current') || '{"screenOtpEnabled":false,"smsOtpEnabled":false,"studioVerificationUsesCampaignFlags":true}') as direct \gset
select public.voiceup_campaign_studio_editor_publish('w-od','other',(:'direct'::jsonb#>>'{revisions,0,id}')::uuid,
  :'direct'::jsonb#>>'{revisions,0,checksum}') as adopted \gset
select cert.assert(:'adopted'::jsonb#>'{current,studioVerificationUsesCampaignFlags}'='true','authorized publication adopts shared flag contract');
select cert.denied($query$select public.voiceup_campaign_studio_editor_history('w-national','national',1000,30)$query$,
  '42501','history pagination rejects foreign campaigns');
select cert.denied($query$select public.voiceup_campaign_studio_editor_history('w-od','odisha',1000,31)$query$,
  '22023','history limits requests to 30');
select public.voiceup_campaign_studio_editor_history('w-od','odisha',1000,2) as head_page \gset
select public.voiceup_campaign_studio_editor_history('w-od','odisha',(:'head_page'::jsonb#>>'{1,sequence}')::bigint,2) as tail_page \gset
select cert.assert(jsonb_array_length(:'head_page'::jsonb)=2 and jsonb_array_length(:'tail_page'::jsonb)=2
 and (:'head_page'::jsonb#>>'{1,sequence}')::bigint>(:'tail_page'::jsonb#>>'{0,sequence}')::bigint, 'history keyset pages are bounded and disjoint');
reset role;
select cert.assert((select data #>> '{campaigns,1,studioPolicy,signing,verification}'='screen_challenge' from public.voiceup_workspaces where id='w-od')
 and (select not campaign ? 'studioPolicy' and campaign->'screenOtpEnabled'='false' and campaign->'smsOtpEnabled'='false'
 from public.voiceup_public_campaign_index where campaign_id='other'), 'versioned contract stays stored while the public runtime uses adopted direct settings');
select cert.assert((select data #>> '{signers,0,ownerAccountId}'='owner-1' and data #>> '{benefits,0,earned}'='17'
 from public.voiceup_workspaces where id='w-od'),'revision upgrade preserves existing ownership and earned benefits');
