\set ON_ERROR_STOP on
insert into auth.users (id) values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
insert into public.voiceup_workspace_members(workspace_id,user_id,role,active) values
 ('w-od','10000000-0000-4000-8000-000000000001','workspace_admin',true),
 ('w-od','10000000-0000-4000-8000-000000000002','campaign_admin',true);
insert into public.workspace_resource_members(workspace_id,user_id,application_key,resource_type,resource_id,role,active) values
 ('w-od','10000000-0000-4000-8000-000000000002','voiceup','campaign','odisha','campaign_admin',true);
insert into public.voiceup_workspaces(id,data,updated_at) values
  ('w-od','{"organization":{"id":"org-od"},"campaigns":[],"signers":[]}', '2026-01-01'),
  ('w-national','{"organization":{"id":"org-national"},"campaigns":[],"signers":[]}', '2026-01-01');
select public.voiceup_commit_workspace_state_v2('w-od','2026-01-01',(select data from public.voiceup_workspaces where id='w-od'),$state$
{
  "organization":{"id":"org-od","subscriptionStatus":"Active","enabledFeatureKeys":[]},
  "campaigns":[
    {"id":"odisha","slug":"odisha-fixture","status":"Published","title":"Existing title","consentText":"Approved consent","screenOtpEnabled":true,"smsOtpEnabled":false,"state":"Odisha","selectedAuthorityId":"existing-authority","adminEmail":"private@example.invalid"},
    {"id":"other","slug":"other-fixture","status":"Published","title":"Other campaign","consentText":"Other consent","studioPolicy":{"signing":{"verification":"screen_challenge"}}}
  ],
  "signers":[{"id":"supporter-1","campaignId":"odisha","status":"verified","source":"online","ownerAccountId":"owner-1"}],
  "scanItems":[{"id":"paper-1","campaignId":"odisha","workspaceId":"w-od"}],
  "benefits":[{"ownerAccountId":"owner-1","earned":17}]
}
$state$,'[]',false) is not null as od_inserted \gset
select public.voiceup_commit_workspace_state_v2('w-national','2026-01-01',(select data from public.voiceup_workspaces where id='w-national'),$state$
{"organization":{"id":"org-national","subscriptionStatus":"Active"},
 "campaigns":[{"id":"national","slug":"national-fixture","status":"Published","title":"National campaign","consentText":"National consent","screenOtpEnabled":true}],"signers":[]}
$state$,'[]',false) is not null as national_inserted \gset

create schema cert;
create function cert.assert(p_ok boolean, p_label text) returns void language plpgsql as $func$
begin
  if p_ok is distinct from true then raise exception 'Assertion failed: %', p_label; end if;
  raise notice 'PASS %', p_label;
end
$func$;
create function cert.denied(p_query text, p_state text, p_label text) returns void language plpgsql as $func$
begin
  begin
    execute p_query;
  exception when others then
    if sqlstate = p_state then raise notice 'PASS %', p_label; return; end if;
    raise;
  end;
  raise exception 'Expected denial: %', p_label;
end
$func$;
grant usage on schema cert to authenticated, anon;
grant execute on all functions in schema cert to authenticated, anon;

select cert.assert(not has_table_privilege('authenticated','public.voiceup_campaign_studio_revisions','select'), 'direct revision table reads denied');
select cert.assert(not has_function_privilege('anon','public.voiceup_campaign_studio_editor_state(text,text)','execute'), 'anonymous RPC grant denied');
select cert.assert(not has_function_privilege('authenticated','public.voiceup_commit_workspace_state_v2(text,timestamp with time zone,jsonb,jsonb,jsonb,boolean,uuid,text)','execute'), 'canonical workspace commit remains internal');
set role anon;
select cert.denied($query$select public.voiceup_campaign_studio_editor_state('w-od','odisha')$query$, '42501', 'anonymous cannot list');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false) as actor \gset
select cert.denied($query$select public.voiceup_campaign_studio_editor_state('w-national','national')$query$, '42501', 'cross workspace denied');
select cert.denied($query$select public.voiceup_campaign_studio_editor_state('w-od','other')$query$, '42501', 'unassigned campaign denied');
select public.voiceup_campaign_studio_editor_state('w-od','odisha') as original \gset
select cert.assert((:'original'::jsonb #>> '{current,title}') = 'Existing title' and not (:'original'::jsonb->'current' ? 'adminEmail'), 'assigned campaign with redacted configuration');
select (:'original'::jsonb->>'currentChecksum') as base \gset
select public.voiceup_campaign_studio_editor_save('w-od','odisha',null,:'base',
  (:'original'::jsonb->'current') || '{"title":"","consentText":""}') as saved \gset
select (:'saved'::jsonb #>> '{revisions,0,id}') as draft_one, (:'saved'::jsonb #>> '{revisions,0,checksum}') as digest_one \gset
select cert.assert((:'saved'::jsonb #>> '{revisions,0,configuration,title}') = '', 'incomplete draft persists');
select cert.assert((:'saved'::jsonb #>> '{current,title}') = 'Existing title', 'draft saves preserve effective configuration');
select cert.denied(format('select public.voiceup_campaign_studio_editor_publish(%L,%L,%L,%L)','w-od','odisha',:'draft_one',:'digest_one'), '22023', 'incomplete draft cannot publish');
select cert.denied(format('select public.voiceup_campaign_studio_editor_save(%L,%L,null,%L,%L)','w-od','odisha',:'base',:'original'::jsonb->'current'), '40001', 'stale editor cannot append');
select cert.denied(format('select public.voiceup_campaign_studio_editor_save(%L,%L,%L,%L,%L)','w-od','odisha',:'draft_one',:'base',(:'original'::jsonb->'current')||'{"adminEmail":"injected"}'), '22023', 'draft RPC rejects protected fields');
select public.voiceup_campaign_studio_editor_save('w-od','odisha',:'draft_one',:'base',
  (:'original'::jsonb->'current') || '{"title":"SMS only","screenOtpEnabled":false,"smsOtpEnabled":true}') as saved \gset
select (:'saved'::jsonb #>> '{revisions,0,id}') as sms_draft, (:'saved'::jsonb #>> '{revisions,0,checksum}') as sms_digest \gset
select cert.denied(format('select public.voiceup_campaign_studio_editor_publish(%L,%L,%L,%L)','w-od','odisha',:'sms_draft',:'sms_digest'), '42501', 'SMS publishing requires allocation');
select public.voiceup_campaign_studio_editor_save('w-od','odisha',:'sms_draft',:'base',
  (:'original'::jsonb->'current') || '{"title":"Odisha revised","screenOtpEnabled":false,"smsOtpEnabled":false}') as saved \gset
select (:'saved'::jsonb #>> '{revisions,0,id}') as revised, (:'saved'::jsonb #>> '{revisions,0,checksum}') as revised_digest \gset
select cert.denied(format('select public.voiceup_campaign_studio_editor_publish(%L,%L,%L,null)','w-od','odisha',:'revised'), '40001', 'NULL checksum rejected');
select cert.denied(format('select public.voiceup_campaign_studio_editor_publish(%L,%L,%L,%L)','w-od','odisha',:'draft_one',:'digest_one'), '40001', 'old draft cannot publish');
select cert.denied(format('select public.voiceup_publish_campaign_studio_revision(%L,%L)',:'revised',:'revised_digest'), '42501', 'legacy RPC cannot publish managed revision');
select public.voiceup_campaign_studio_editor_publish('w-od','odisha',:'revised',:'revised_digest') as publication \gset
select cert.assert((:'publication'::jsonb #>> '{current,title}') = 'Odisha revised', 'assigned admin publishes exact saved revision');
select public.voiceup_campaign_studio_editor_publish('w-od','odisha',:'revised',:'revised_digest') as replay \gset
select cert.assert(:'replay'::jsonb = :'publication'::jsonb, 'publication replay returns same revision');
reset role;
select cert.assert((select campaign->>'title'='Odisha revised' and campaign->'screenOtpEnabled'='false'
  and campaign->'smsOtpEnabled'='false' and campaign->>'state'='Odisha'
  and campaign->>'selectedAuthorityId'='existing-authority' and not campaign ? 'adminEmail'
  from public.voiceup_public_campaign_index where workspace_id='w-od' and campaign_id='odisha'), 'public direct config preserves Odisha and redaction');
select cert.assert((select campaign->>'title'='National campaign' from public.voiceup_public_campaign_index where campaign_id='national'), 'other workspace projection unchanged');
select cert.assert((select data #>> '{signers,0,ownerAccountId}'='owner-1' and data #>> '{benefits,0,earned}'='17'
  and data #>> '{scanItems,0,id}'='paper-1' from public.voiceup_workspaces where id='w-od'), 'participation ownership and benefits preserved');
select cert.assert((select count(*)=1 and min(actor_user_id::text)='10000000-0000-4000-8000-000000000002'
  from public.voiceup_campaign_configuration_history where campaign_id='odisha' and change_source='campaign_studio_revision'), 'replay writes only one canonical audit row');
select cert.denied($query$update public.voiceup_workspaces set data=jsonb_set(data,'{campaigns,0,title}','"legacy override"') where id='w-od'$query$, '42501', 'legacy workspace writer cannot bypass managed fields');
update public.voiceup_workspaces set data=jsonb_set(data,'{organization,enabledFeatureKeys}','["sms"]') where id='w-od';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false) as actor \gset
select public.voiceup_campaign_studio_editor_state('w-od','odisha') as resumed \gset
select cert.assert((:'resumed'::jsonb #>> '{revisions,0,id}') = :'revised', 'second operator resumes saved revision');
select public.voiceup_campaign_studio_editor_save('w-od','odisha',:'revised',:'resumed'::jsonb->>'currentChecksum',
   (:'resumed'::jsonb->'current') || '{"title":"Odisha both","screenOtpEnabled":true,"smsOtpEnabled":true}') as both_saved \gset
select public.voiceup_campaign_studio_editor_publish('w-od','odisha',(:'both_saved'::jsonb #>> '{revisions,0,id}')::uuid,
   :'both_saved'::jsonb #>> '{revisions,0,checksum}') as both_published \gset
select cert.assert((:'both_published'::jsonb #> '{current,screenOtpEnabled}')='true'
  and (:'both_published'::jsonb #> '{current,smsOtpEnabled}')='true', 'both methods publish with allocation');
select public.voiceup_campaign_studio_editor_save('w-od','odisha',
   (:'both_published'::jsonb #>> '{revisions,0,id}')::uuid, :'both_published'::jsonb->>'currentChecksum',
   null, :'revised') as restore \gset
select cert.assert((:'restore'::jsonb #>> '{revisions,0,configuration,title}')='Odisha revised'
  and (:'restore'::jsonb #>> '{current,title}')='Odisha both', 'restore makes a draft and preserves public configuration');
select public.voiceup_campaign_studio_editor_publish('w-od','odisha',(:'restore'::jsonb #>> '{revisions,0,id}')::uuid,
   :'restore'::jsonb #>> '{revisions,0,checksum}') as restored \gset
select cert.assert((:'restored'::jsonb #>> '{current,title}')='Odisha revised', 'explicit publication applies restore');
select public.voiceup_campaign_studio_editor_state('w-od','other') as versioned \gset
select cert.denied(format('select public.voiceup_campaign_studio_editor_save(%L,%L,null,%L,%L)','w-od','other',
   :'versioned'::jsonb->>'currentChecksum',(:'versioned'::jsonb->'current')||'{"screenOtpEnabled":false}'),
   '42501', 'existing versioned verification is preserved');
reset role;
select cert.assert((select data #>> '{signers,0,ownerAccountId}'='owner-1' and data #>> '{benefits,0,earned}'='17'
  from public.voiceup_workspaces where id='w-od'), 'published restore preserves ownership and benefits');
