\set ON_ERROR_STOP on
begin;
set local statement_timeout = '12s';

insert into auth.users(id) values
 ('49110000-0000-4000-8000-000000000001'),('49110000-0000-4000-8000-000000000002'),
 ('49110000-0000-4000-8000-000000000003'),('49110000-0000-4000-8000-000000000004');
insert into public.voiceup_accounts(auth_user_id) select id from auth.users
where id in ('49110000-0000-4000-8000-000000000001','49110000-0000-4000-8000-000000000002',
 '49110000-0000-4000-8000-000000000003','49110000-0000-4000-8000-000000000004')
on conflict (auth_user_id) do nothing;
insert into location.datasets(id,authority,source_dataset,dataset_version,effective_date,checksum,status)
values('49110000-0000-4000-8000-000000000008','test-plan','test-plan','1',current_date,'plan-cert','active');
insert into location.dataset_releases(scope_key,geographic_scope,authority,source_dataset,dataset_id)
values('test-plan','test-plan','test-plan','test-plan','49110000-0000-4000-8000-000000000008');
insert into location.nodes(dataset_id,node_id,official_code,level,entity_kind,display_name,display_name_normalized)
values('49110000-0000-4000-8000-000000000008','plan-country','PL','country','country','Fixtureland','fixtureland');
insert into public.voiceup_workspaces(id,data) values ('plan-cert-w',jsonb_build_object(
 'organization',jsonb_build_object('id','plan-cert-w','name','Synthetic Plan'),
 'campaigns',jsonb_build_array(jsonb_build_object(
 'id','plan-cert-c','slug','plan-cert-c','title','Synthetic Plan','status','Published','country','Fixtureland',
 'locationReference',jsonb_build_object('schemaVersion','voiceup.location-reference/v1','verificationState','canonical_verified',
 'canonicalNodeId','plan-country','officialCode','PL','labelSnapshot','Fixtureland','level','country','entityKind','country',
 'authority','test-plan','sourceDataset','test-plan','datasetVersion','1','parents','[]'::jsonb,'lineageSnapshot','[]'::jsonb,
 'validation','{}'::jsonb)
 ))));
insert into public.voiceup_campaign_identity_registry(campaign_id,normalized_slug,workspace_id,organization_id)
values('plan-cert-c','plan-cert-c','plan-cert-w','plan-cert-w') on conflict do nothing;
insert into public.voiceup_workspace_members(workspace_id,user_id,role,active)
values('plan-cert-w','49110000-0000-4000-8000-000000000001','workspace_admin',true);
insert into public.voiceup_role_assignments(
 assignment_id,tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,account_id,role_id,status,origin,approved_by
)
select row.assignment_id,'plan-cert-w','plan-cert-w','plan-cert-c',row.jurisdiction,row.path,a.account_id,'volunteer','active','legacy',owner.account_id
from (values
 ('49110000-0000-4000-8000-000000000012'::uuid,'49110000-0000-4000-8000-000000000002'::uuid,'Fixtureland',array['Fixtureland']),
 ('49110000-0000-4000-8000-000000000013'::uuid,'49110000-0000-4000-8000-000000000003'::uuid,'Fixtureland',array['Fixtureland']),
 ('49110000-0000-4000-8000-000000000014'::uuid,'49110000-0000-4000-8000-000000000004'::uuid,'Fixtureland',array['Fixtureland','Outside'])
) row(assignment_id,user_id,jurisdiction,path)
join public.voiceup_accounts a on a.auth_user_id=row.user_id
join public.voiceup_accounts owner on owner.auth_user_id='49110000-0000-4000-8000-000000000001';

set local role authenticated;
set local request.jwt.claim.sub='49110000-0000-4000-8000-000000000001';
do $$
declare v_id uuid;
begin
  if jsonb_array_length(public.voiceup_read_campaign_plan_work('plan-cert-w','plan-cert-c')->'assignees')<>2
    then raise exception 'Eligible assignee list mismatch'; end if;
  begin
    perform public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c',null,'49110000-0000-4000-8000-000000000019',null,
      '49110000-0000-4000-8000-000000000014','Outside jurisdiction',10,null,current_date,current_date+3);
    raise exception 'Outside jurisdiction accepted';
  exception when invalid_parameter_value then null; end;
  v_id:=public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c',null,'49110000-0000-4000-8000-000000000020',null,
      '49110000-0000-4000-8000-000000000012','Synthetic work',10,null,current_date,current_date+3);
  if public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c',null,v_id,null,
      '49110000-0000-4000-8000-000000000012','Synthetic work',10,null,current_date,current_date+3) is distinct from v_id
    then raise exception 'Retry did not return the original work'; end if;
end $$;

set local request.jwt.claim.sub='49110000-0000-4000-8000-000000000002';
do $$
begin
  perform public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c','49110000-0000-4000-8000-000000000020',null,1,null,null,null,4,null,null);
  begin
    perform public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c','49110000-0000-4000-8000-000000000020',null,1,null,null,null,6,null,null);
    raise exception 'Stale progress edit accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.voiceup_read_campaign_plan_work('other-tenant','plan-cert-c');
    raise exception 'Cross-tenant report accepted';
  exception when insufficient_privilege then null; end;
end $$;

set local request.jwt.claim.sub='49110000-0000-4000-8000-000000000001';
select public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c','49110000-0000-4000-8000-000000000020',null,2,
  '49110000-0000-4000-8000-000000000013',null,null,null,null,null);

set local request.jwt.claim.sub='49110000-0000-4000-8000-000000000002';
do $$
begin
  if jsonb_array_length(public.voiceup_read_campaign_plan_work('plan-cert-w','plan-cert-c')->'work')<>0 then
    raise exception 'Previous assignee can still read';
  end if;
  begin
    perform public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c','49110000-0000-4000-8000-000000000020',null,3,null,null,null,5,null,null);
    raise exception 'Previous assignee can still write';
  exception when insufficient_privilege then null; end;
end $$;

set local request.jwt.claim.sub='49110000-0000-4000-8000-000000000003';
select public.voiceup_save_campaign_plan_work('plan-cert-w','plan-cert-c','49110000-0000-4000-8000-000000000020',null,3,null,null,null,10,null,null);
do $$
begin
  if public.voiceup_read_campaign_plan_work('plan-cert-w','plan-cert-c')#>>'{work,0,status}' is distinct from 'complete'
    then raise exception 'Assigned person cannot see persisted status'; end if;
end $$;

reset role;
do $$
begin
  if (select count(*) from public.voiceup_campaign_plan_work where workspace_id='plan-cert-w')<>1
    or (select count(*) from public.voiceup_campaign_plan_work_history where work_id='49110000-0000-4000-8000-000000000020')<>4
    or (select snapshot->>'progress' from public.voiceup_campaign_plan_work_history where work_id='49110000-0000-4000-8000-000000000020' and revision=3) is distinct from '4'
    then raise exception 'Persisted history, retry or reassignment changed'; end if;
  if has_table_privilege('authenticated','public.voiceup_campaign_plan_work','UPDATE')
    or has_table_privilege('anon','public.voiceup_campaign_plan_work','SELECT') then raise exception 'Direct table privileges enabled'; end if;
end $$;
rollback;

