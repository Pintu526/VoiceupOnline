\set ON_ERROR_STOP on
-- Deliberately strict certification gate. Service-backed workspace writes must
-- honor the real actor's delegation, not only the service JWT's authority.
select cert.assert(exists(select 1 from public.workspace_resource_members
 where workspace_id='w-od' and resource_id='odisha' and user_id='10000000-0000-4000-8000-000000000002'
 and active and revoked_at is null and cp2_expires_at<statement_timestamp()),'service-boundary fixture has an expired active delegation');
set request.jwt.claim.sub='';
set request.jwt.claim.role='service_role';
select cert.denied($q$
 select public.voiceup_commit_workspace_state_v2(id,updated_at,data,
  jsonb_set(data,'{signers,0,name}','"Expired delegated actor operation"'),'[]'::jsonb,false,
  '10000000-0000-4000-8000-000000000002','workspace_save')
 from public.voiceup_workspaces where id='w-od'
$q$,'42501','service-backed operational write rejects expired real actor');
update public.workspace_resource_members set cp2_expires_at=null where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000002';
select public.voiceup_commit_workspace_state_v2(id,updated_at,data,
 jsonb_set(data,'{signers,0,name}','"Authorized delegated operation"'),'[]'::jsonb,false,
 '10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od';
select cert.assert((select data#>>'{signers,0,name}'='Authorized delegated operation' and data#>>'{signers,0,ownerAccountId}'='owner-1'
 and data#>>'{benefits,0,earned}'='17' from public.voiceup_workspaces where id='w-od'),'active delegated operation preserves permanent ownership and earned benefits');
update public.workspace_resource_members set revoked_at=clock_timestamp() where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000002';
select cert.denied($q$select public.voiceup_commit_workspace_state_v2(id,updated_at,data,
 jsonb_set(data,'{signers,0,name}','"Revoked actor bypass"'),'[]'::jsonb,false,
 '10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od'$q$,'42501','service-backed operational write rejects revoked real actor');
update public.workspace_resource_members set revoked_at=null where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000002';
select cert.denied($q$select public.voiceup_commit_workspace_state_v2(id,updated_at,data,
 jsonb_set(data,'{campaigns,1,title}','"Unassigned campaign bypass"'),'[]'::jsonb,false,
 '10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od'$q$,'42501','service-backed operation cannot change another campaign');
select cert.denied($q$select public.voiceup_commit_workspace_state_v2(id,updated_at,data,
 jsonb_set(data,'{organization,plan}','"Starter"'),'[]'::jsonb,false,
 '10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od'$q$,'42501','delegate cannot manufacture workspace commercial authority');
update public.voiceup_workspace_members set active=false where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000002';
select cert.denied($q$select public.voiceup_commit_workspace_state_v2(id,updated_at,data,
 jsonb_set(data,'{signers,0,name}','"Inactive actor bypass"'),'[]'::jsonb,false,
 '10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od'$q$,'42501','inactive workspace membership cannot operate through service');
insert into public.organization_members(user_id,role) values('10000000-0000-4000-8000-000000000002','platform_owner');
select public.voiceup_commit_workspace_state_v2(id,updated_at,data,
 jsonb_set(data,'{signers,0,name}','"Existing platform authority"'),'[]'::jsonb,false,
 '10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od';
select cert.assert((select data#>>'{signers,0,name}'='Existing platform authority' from public.voiceup_workspaces where id='w-od'),'existing global platform authority remains valid');
-- Isolate additional negative cases from existing fixture state.
begin;
delete from public.organization_members where user_id='10000000-0000-4000-8000-000000000002' and role='platform_owner';
select cert.denied($q$select public.voiceup_commit_workspace_state_v2(id,updated_at,data,data,'[]'::jsonb,false,null,'workspace_save') from public.voiceup_workspaces where id='w-od'$q$,'42501','legacy writer rejects missing actor');
update public.voiceup_workspace_members set role='workspace_admin',active=false where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000002';
select cert.denied($q$select public.voiceup_commit_workspace_state_v2(id,updated_at,data,data,'[]'::jsonb,false,'10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od'$q$,'42501','inactive workspace admin denied');
update public.voiceup_workspace_members set active=true where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000002';
select cert.denied($q$select public.voiceup_cp2_commit_authorized_workspace(id,updated_at,data,data,'[]'::jsonb,false,'10000000-0000-4000-8000-000000000002','workspace_save','workspace_member','campaign_admin',null) from public.voiceup_workspaces where id='w-od'$q$,'42501','changed member role denied');
select cert.denied($q$select public.voiceup_cp2_commit_authorized_workspace(id,updated_at,data,data,'[]'::jsonb,false,null,'workspace_save','customer_session','organization_admin',null) from public.voiceup_workspaces where id='w-od'$q$,'42501','missing customer session denied');
select cert.denied($q$select public.voiceup_cp2_commit_authorized_workspace(id,updated_at,data,data,'[]'::jsonb,false,null,'workspace_save','unknown','organization_admin',null) from public.voiceup_workspaces where id='w-od'$q$,'42501','unknown authorization route denied');
delete from public.voiceup_workspace_members where workspace_id='w-od' and user_id='10000000-0000-4000-8000-000000000002';
select cert.denied($q$select public.voiceup_commit_workspace_state_v2(id,updated_at,data,data,'[]'::jsonb,false,'10000000-0000-4000-8000-000000000002','workspace_save') from public.voiceup_workspaces where id='w-od'$q$,'42501','deleted membership denied');
rollback;
