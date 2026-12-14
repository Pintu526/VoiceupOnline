-- ORGANISE server-authorized command boundary.
-- Requires 20261210101300 and the reviewed CP2 authorization sequence through 20261210101200.
begin;

create or replace function public.voiceup_organise_path_contains(p_authority text[],p_target text[])
returns boolean language sql immutable set search_path=pg_catalog as $$
  select cardinality(p_authority)>0 and cardinality(p_authority)<=cardinality(p_target)
    and p_target[1:cardinality(p_authority)]=p_authority
$$;
revoke all on function public.voiceup_organise_path_contains(text[],text[]) from public,anon,authenticated;

create or replace function public.voiceup_get_role_management_snapshot(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_account uuid:=public.voiceup_organise_current_account_id(); v_review boolean;
begin
  if v_account is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  v_review:=public.voiceup_organise_can_review(p_workspace_id,p_campaign_id);
  if not v_review and not exists(
    select 1 from public.voiceup_role_applications a where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and a.applicant_account_id=v_account
    union all select 1 from public.voiceup_role_assignments a where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and a.account_id=v_account
    union all select 1 from public.voiceup_role_invitations i where i.workspace_id=p_workspace_id and i.campaign_id=p_campaign_id and i.intended_account_id=v_account
  ) then raise exception using errcode='42501',message='organise_scope_forbidden'; end if;
  return jsonb_build_object(
    'policy',(select to_jsonb(p) from public.voiceup_role_policies p where p.policy_id='campaignos-organise' and p.active),
    'invitations',(select coalesce(jsonb_agg((to_jsonb(i) - 'token_hash') order by i.created_at desc),'[]'::jsonb) from public.voiceup_role_invitations i
      where i.workspace_id=p_workspace_id and i.campaign_id=p_campaign_id and (v_review or i.intended_account_id=v_account)),
    'applications',(select coalesce(jsonb_agg(to_jsonb(a) order by a.submitted_at desc),'[]'::jsonb) from public.voiceup_role_applications a
      where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and (v_review or a.applicant_account_id=v_account)),
    'assignments',(select coalesce(jsonb_agg(to_jsonb(a) order by a.approved_at desc),'[]'::jsonb) from public.voiceup_role_assignments a
      where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and (v_review or a.account_id=v_account)),
    'relationships',(select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]'::jsonb) from public.voiceup_role_reporting_relationships r
      where r.workspace_id=p_workspace_id and r.campaign_id=p_campaign_id and (v_review or r.volunteer_account_id=v_account or r.manager_account_id=v_account)),
    'proposals',(select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc),'[]'::jsonb) from public.voiceup_role_reporting_proposals p
      where p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id and (v_review or p.requester_account_id=v_account))
  );
end $$;

create or replace function public.voiceup_create_role_invitation(
  p_workspace_id text,p_campaign_id text,p_role_id text,p_intended_account_id uuid,
  p_jurisdiction_id text,p_jurisdiction_path text[],p_token_hash text,p_expires_at timestamptz,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_id uuid; v_authorized boolean;
begin
  if v_actor is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  if p_role_id not in ('volunteer','coordinator') or cardinality(p_jurisdiction_path)=0 or p_expires_at<=statement_timestamp()
    or length(coalesce(p_token_hash,''))<32 then raise exception using errcode='22023',message='organise_invitation_invalid'; end if;
  v_authorized:=public.voiceup_organise_can_review(p_workspace_id,p_campaign_id);
  if not v_authorized and p_role_id='volunteer' then
    select exists(select 1 from public.voiceup_role_assignments a where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id
      and a.account_id=v_actor and a.role_id='coordinator' and a.status='active'
      and public.voiceup_organise_path_contains(a.jurisdiction_path,p_jurisdiction_path)) into v_authorized;
  end if;
  if not v_authorized then raise exception using errcode='42501',message='organise_invitation_forbidden'; end if;
  insert into public.voiceup_role_invitations(tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,role_id,
    inviter_account_id,intended_account_id,token_hash,status,policy_id,policy_version,expires_at)
  select p_workspace_id,p_workspace_id,p_campaign_id,p_jurisdiction_id,p_jurisdiction_path,p_role_id,v_actor,p_intended_account_id,
    p_token_hash,'pending',policy_id,version,p_expires_at from public.voiceup_role_policies where policy_id='campaignos-organise' and active
  returning invitation_id into v_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,v_actor,'role.invitation.created','invitation',v_id,jsonb_build_object('roleId',p_role_id));
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,p_intended_account_id,'role.invitation.created',v_id)
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;
  return v_id;
end $$;

create or replace function public.voiceup_accept_role_invitation(p_invitation_id uuid,p_token_hash text,p_expected_version integer,p_operation_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_account uuid:=public.voiceup_organise_current_account_id(); v_inv public.voiceup_role_invitations%rowtype;
begin
  if v_account is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  select * into v_inv from public.voiceup_role_invitations where invitation_id=p_invitation_id for update;
  if not found then raise exception using errcode='P0002',message='organise_invitation_not_found'; end if;
  if v_inv.version is distinct from p_expected_version then raise exception using errcode='40001',message='organise_invitation_stale'; end if;
  if v_inv.status<>'pending' or v_inv.intended_account_id is distinct from v_account or p_token_hash is null or v_inv.token_hash is distinct from p_token_hash
    or statement_timestamp()>=v_inv.expires_at then raise exception using errcode='42501',message='organise_invitation_acceptance_invalid'; end if;
  update public.voiceup_role_invitations set status='accepted',accepted_at=statement_timestamp(),version=version+1 where invitation_id=v_inv.invitation_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id)
  values(p_operation_id,v_inv.tenant_id,v_inv.workspace_id,v_inv.campaign_id,v_account,'role.invitation.accepted','invitation',v_inv.invitation_id);
end $$;

create or replace function public.voiceup_revoke_role_invitation(
 p_invitation_id uuid,p_expected_version integer,p_reason text,p_operation_id uuid
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_inv public.voiceup_role_invitations%rowtype;
begin
  select * into v_inv from public.voiceup_role_invitations where invitation_id=p_invitation_id for update;
  if not found then raise exception using errcode='P0002',message='organise_invitation_not_found'; end if;
  if v_actor is null or not public.voiceup_organise_can_review(v_inv.workspace_id,v_inv.campaign_id) then
    raise exception using errcode='42501',message='organise_invitation_revocation_forbidden'; end if;
  if v_inv.version is distinct from p_expected_version then raise exception using errcode='40001',message='organise_invitation_stale'; end if;
  if v_inv.status not in ('pending','accepted') or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='22023',message='organise_invitation_not_revocable'; end if;
  update public.voiceup_role_invitations set status='revoked',revoked_at=statement_timestamp(),revoked_by=v_actor,
    revocation_reason=btrim(p_reason),version=version+1 where invitation_id=v_inv.invitation_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_inv.tenant_id,v_inv.workspace_id,v_inv.campaign_id,v_actor,'role.invitation.revoked','invitation',v_inv.invitation_id,
    jsonb_build_object('reason',btrim(p_reason)));
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(p_operation_id,v_inv.tenant_id,v_inv.workspace_id,v_inv.campaign_id,v_inv.intended_account_id,'role.invitation.revoked',v_inv.invitation_id)
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;
end $$;

create or replace function public.voiceup_organise_policy_days(
 p_policy_id text,p_policy_version integer,p_setting text
) returns integer language plpgsql stable security definer
set search_path=pg_catalog,public as $$
declare v_days integer;
begin
  if p_setting not in (
    'rejectionCooldownDays',
    'reviewSlaDays',
    'applicationExpiryDays',
    'invitationSubmissionWindowDays'
  ) or p_setting is null then
    raise exception using errcode='22023',
      message='organise_policy_setting_invalid';
  end if;

  select (configuration->>p_setting)::integer into v_days
  from public.voiceup_role_policies
  where policy_id=p_policy_id and version=p_policy_version;

  if not found or v_days is null or v_days<=0 then
    raise exception using errcode='22023',
      message='organise_policy_duration_invalid';
  end if;

  return v_days;
end $$;

revoke all on function public.voiceup_organise_policy_days(text,integer,text)
from public,anon,authenticated;

create or replace function public.voiceup_submit_role_application(
 p_eligibility_snapshot_id uuid,p_invitation_id uuid,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_account uuid:=public.voiceup_organise_current_account_id(); v_e public.voiceup_role_eligibility_snapshots%rowtype;
 v_i public.voiceup_role_invitations%rowtype; v_id uuid; v_now timestamptz:=statement_timestamp();
begin
  if v_account is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  select * into v_e from public.voiceup_role_eligibility_snapshots where eligibility_snapshot_id=p_eligibility_snapshot_id for share;
  if not found or v_e.account_id<>v_account or not v_e.eligible or not v_e.profile_complete or v_e.valid_until<=v_now then
    raise exception using errcode='42501',message='organise_eligibility_invalid'; end if;
  if p_invitation_id is not null then
    select * into v_i from public.voiceup_role_invitations where invitation_id=p_invitation_id for update;
    if not found or v_i.status<>'accepted' or v_i.accepted_at is null or v_i.accepted_at>=v_i.expires_at
      or v_i.intended_account_id<>v_account or v_i.role_id<>v_e.role_id or v_i.workspace_id<>v_e.workspace_id
      or v_i.campaign_id<>v_e.campaign_id or v_i.jurisdiction_id<>v_e.jurisdiction_id or v_i.jurisdiction_path<>v_e.jurisdiction_path
      or v_i.policy_id<>v_e.policy_id or v_i.policy_version<>v_e.policy_version or v_i.consumed_by_application_id is not null
      or v_now>v_i.accepted_at+make_interval(days=>public.voiceup_organise_policy_days(v_i.policy_id,v_i.policy_version,'invitationSubmissionWindowDays')) or v_e.invitation_id is distinct from v_i.invitation_id then
      raise exception using errcode='42501',message='organise_invitation_binding_invalid'; end if;
  elsif v_e.invitation_id is not null or v_e.qualification_count<v_e.qualification_required then
    raise exception using errcode='42501',message='organise_qualification_threshold_required';
  end if;
  if exists (
    select 1
    from public.voiceup_role_applications a
    where a.tenant_id=v_e.tenant_id
      and a.workspace_id=v_e.workspace_id
      and a.campaign_id=v_e.campaign_id
      and a.applicant_account_id=v_account
      and a.role_id=v_e.role_id
      and a.jurisdiction_id=v_e.jurisdiction_id
      and a.status='rejected'
      and (
        a.reviewed_at is null
        or v_now < a.reviewed_at + make_interval(
          days=>public.voiceup_organise_policy_days(
            a.policy_id,a.policy_version,'rejectionCooldownDays'
          )
        )
      )
  ) then
    raise exception using errcode='42501',
      message='organise_rejection_cooldown_active';
  end if;
  insert into public.voiceup_role_applications(tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
    applicant_account_id,role_id,status,policy_id,policy_version,invitation_id,eligibility_snapshot_id,submitted_at,review_due_at,expires_at)
  values(v_e.tenant_id,v_e.workspace_id,v_e.campaign_id,v_e.jurisdiction_id,v_e.jurisdiction_path,v_account,v_e.role_id,'submitted',
    v_e.policy_id,v_e.policy_version,p_invitation_id,v_e.eligibility_snapshot_id,v_now,v_now+make_interval(days=>public.voiceup_organise_policy_days(v_e.policy_id,v_e.policy_version,'reviewSlaDays')),v_now+make_interval(days=>public.voiceup_organise_policy_days(v_e.policy_id,v_e.policy_version,'applicationExpiryDays')))
  returning application_id into v_id;
  if p_invitation_id is not null then update public.voiceup_role_invitations set consumed_by_application_id=v_id,version=version+1 where invitation_id=p_invitation_id; end if;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_e.tenant_id,v_e.workspace_id,v_e.campaign_id,v_account,'role.application.submitted','application',v_id,
    jsonb_build_object('roleId',v_e.role_id,'invitationId',p_invitation_id));
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(p_operation_id,v_e.tenant_id,v_e.workspace_id,v_e.campaign_id,v_account,'role.application.submitted',v_id)
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;
  return v_id;
end $$;

create or replace function public.voiceup_decide_role_application(
 p_application_id uuid,p_expected_version integer,p_decision text,p_reason text,
 p_current_eligibility_snapshot_id uuid,p_assignment_id uuid,p_operation_id uuid
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_reviewer uuid:=public.voiceup_organise_current_account_id(); v_a public.voiceup_role_applications%rowtype;
 v_e public.voiceup_role_eligibility_snapshots%rowtype; v_i public.voiceup_role_invitations%rowtype; v_now timestamptz:=statement_timestamp();
begin
  select * into v_a from public.voiceup_role_applications where application_id=p_application_id for update;
  if not found then raise exception using errcode='P0002',message='organise_application_not_found'; end if;
  if v_reviewer is null or not public.voiceup_organise_can_review(v_a.workspace_id,v_a.campaign_id) or v_reviewer=v_a.applicant_account_id then
    raise exception using errcode='42501',message='organise_reviewer_forbidden'; end if;
  if v_a.version is distinct from p_expected_version then raise exception using errcode='40001',message='organise_application_stale'; end if;
  if v_a.status not in ('submitted','under_review','more_information_required') or v_now>=v_a.expires_at
    or p_decision not in ('under_review','more_information_required','approved','rejected') or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='22023',message='organise_decision_invalid'; end if;
  if exists(select 1 from public.voiceup_role_invitations i where i.invitation_id=v_a.invitation_id and i.inviter_account_id=v_reviewer) then
    raise exception using errcode='42501',message='organise_inviter_approver_separation_required'; end if;
  if p_decision='approved' then
    select * into v_e from public.voiceup_role_eligibility_snapshots where eligibility_snapshot_id=p_current_eligibility_snapshot_id for share;
    if not found or v_e.account_id<>v_a.applicant_account_id or v_e.role_id<>v_a.role_id or v_e.workspace_id<>v_a.workspace_id
      or v_e.campaign_id<>v_a.campaign_id or v_e.jurisdiction_id<>v_a.jurisdiction_id or v_e.policy_id<>v_a.policy_id
      or v_e.policy_version<>v_a.policy_version
      or v_e.tenant_id is distinct from v_a.tenant_id
      or v_e.jurisdiction_path is distinct from v_a.jurisdiction_path
      or v_e.invitation_id is distinct from v_a.invitation_id
      or v_e.eligible is distinct from true
      or v_e.profile_complete is distinct from true
      or v_e.valid_until is null or v_e.valid_until<=v_now
      or (
        v_a.invitation_id is null and (
          v_e.qualification_count is null
          or v_e.qualification_required is null
          or v_e.qualification_count<v_e.qualification_required
        )
      ) then
      raise exception using errcode='42501',message='organise_decision_eligibility_invalid'; end if;
    if v_a.invitation_id is not null then
      select * into v_i from public.voiceup_role_invitations where invitation_id=v_a.invitation_id for share;
      if not found or v_i.status<>'accepted' or v_i.accepted_at is null
        or v_i.consumed_by_application_id is distinct from v_a.application_id or v_i.intended_account_id<>v_a.applicant_account_id
        or v_a.submitted_at>v_i.accepted_at+make_interval(days=>public.voiceup_organise_policy_days(v_a.policy_id,v_a.policy_version,'invitationSubmissionWindowDays')) then raise exception using errcode='42501',message='organise_invitation_binding_invalid'; end if;
    end if;
    if p_assignment_id is null then raise exception using errcode='22023',message='organise_assignment_id_required'; end if;
    insert into public.voiceup_role_assignments(assignment_id,tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
      account_id,role_id,status,origin,application_id,approved_at,approved_by)
    values(p_assignment_id,v_a.tenant_id,v_a.workspace_id,v_a.campaign_id,v_a.jurisdiction_id,v_a.jurisdiction_path,
      v_a.applicant_account_id,v_a.role_id,'active',case when v_a.invitation_id is null then 'application' else 'invitation' end,
      v_a.application_id,v_now,v_reviewer);
  end if;
  update public.voiceup_role_applications set status=p_decision,reviewed_by=v_reviewer,reviewed_at=v_now,
    decision_reason=btrim(p_reason),version=version+1 where application_id=v_a.application_id;
  insert into public.voiceup_role_approval_decisions(application_id,reviewer_account_id,decision,reason,eligibility_snapshot_id,decided_at)
  values(v_a.application_id,v_reviewer,p_decision,btrim(p_reason),p_current_eligibility_snapshot_id,v_now);
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(
    p_operation_id,v_a.tenant_id,v_a.workspace_id,v_a.campaign_id,
    v_a.applicant_account_id,'role.application.'||p_decision,
    v_a.application_id
  )
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;

  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_a.tenant_id,v_a.workspace_id,v_a.campaign_id,v_reviewer,'role.application.'||p_decision,'application',v_a.application_id,
    jsonb_build_object('reason',btrim(p_reason),'assignmentId',p_assignment_id));
end $$;

create or replace function public.voiceup_organise_apply_reporting_relationship(
 p_workspace_id text,p_campaign_id text,p_volunteer_assignment_id uuid,p_expected_volunteer_version integer,
 p_manager_assignment_id uuid,p_expected_manager_version integer,p_relationship_id uuid,p_actor_account_id uuid,p_allow_qualification boolean
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_v public.voiceup_role_assignments%rowtype; v_m public.voiceup_role_assignments%rowtype; v_old uuid; v_cycle boolean;
begin
  select * into v_v from public.voiceup_role_assignments where assignment_id=p_volunteer_assignment_id for update;
  select * into v_m from public.voiceup_role_assignments where assignment_id=p_manager_assignment_id for share;
  if not found or v_v.assignment_id is null or v_m.assignment_id is null then raise exception using errcode='P0002',message='organise_reporting_assignment_not_found'; end if;
  if v_v.workspace_id<>p_workspace_id or v_v.campaign_id<>p_campaign_id or v_m.workspace_id<>p_workspace_id or v_m.campaign_id<>p_campaign_id
    or v_v.tenant_id is distinct from v_m.tenant_id or v_v.role_id<>'volunteer' or (v_m.role_id<>'coordinator' and not (p_allow_qualification is true and v_m.role_id='volunteer')) or v_v.status<>'active' or v_m.status<>'active'
    or v_v.version is distinct from p_expected_volunteer_version
    or v_m.version is distinct from p_expected_manager_version or v_v.account_id=v_m.account_id
    or not public.voiceup_organise_path_contains(v_m.jurisdiction_path,v_v.jurisdiction_path) then
    raise exception using errcode='40001',message='organise_reporting_assignment_invalid_or_stale'; end if;
  select relationship_id into v_old from public.voiceup_role_reporting_relationships
    where volunteer_assignment_id=v_v.assignment_id and status='active' for update;
  if exists(select 1 from public.voiceup_role_reporting_relationships where relationship_id=v_old and manager_assignment_id=v_m.assignment_id) then
    raise exception using errcode='23505',message='organise_reporting_assignment_unchanged'; end if;
  with recursive chain(account_id,depth) as (
    select v_m.account_id,0
    union all
    select r.manager_account_id,c.depth+1 from chain c join public.voiceup_role_reporting_relationships r
      on r.volunteer_account_id=c.account_id and r.status='active' and r.workspace_id=p_workspace_id and r.campaign_id=p_campaign_id and r.tenant_id=v_v.tenant_id and r.relationship_id is distinct from v_old where c.depth<100
  ) select exists(select 1 from chain where account_id=v_v.account_id or depth=100) into v_cycle;
  if v_cycle then raise exception using errcode='23514',message='organise_reporting_hierarchy_cycle'; end if;
  if v_old is not null then update public.voiceup_role_reporting_relationships set status='revoked',revoked_at=statement_timestamp(),
    revoked_by=p_actor_account_id,version=version+1 where relationship_id=v_old; end if;
  update public.voiceup_role_assignments set reports_to_account_id=v_m.account_id,version=version+1 where assignment_id=v_v.assignment_id;
  insert into public.voiceup_role_reporting_relationships(relationship_id,tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
    manager_assignment_id,manager_account_id,volunteer_assignment_id,volunteer_account_id,status,created_by)
  values(p_relationship_id,v_v.tenant_id,v_v.workspace_id,v_v.campaign_id,v_v.jurisdiction_id,v_v.jurisdiction_path,
    v_m.assignment_id,v_m.account_id,v_v.assignment_id,v_v.account_id,'active',p_actor_account_id);
  return p_relationship_id;
end $$;
revoke all on function public.voiceup_organise_apply_reporting_relationship(text,text,uuid,integer,uuid,integer,uuid,uuid,boolean) from public,anon,authenticated;

create or replace function public.voiceup_assign_role_reporting_manager(
 p_workspace_id text,p_campaign_id text,p_volunteer_assignment_id uuid,p_expected_volunteer_version integer,
 p_manager_assignment_id uuid,p_expected_manager_version integer,p_relationship_id uuid,p_reason text,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_id uuid;
begin
  if v_actor is null or not public.voiceup_organise_can_review(p_workspace_id,p_campaign_id) or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='42501',message='organise_reporting_assignment_forbidden'; end if;
  v_id:=public.voiceup_organise_apply_reporting_relationship(p_workspace_id,p_campaign_id,p_volunteer_assignment_id,
    p_expected_volunteer_version,p_manager_assignment_id,p_expected_manager_version,p_relationship_id,v_actor,true);
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,v_actor,'role.reporting_relationship.assigned','relationship',v_id,
    jsonb_build_object('volunteerAssignmentId',p_volunteer_assignment_id,'managerAssignmentId',p_manager_assignment_id,'reason',btrim(p_reason)));
  return v_id;
end $$;

create or replace function public.voiceup_request_role_reporting_assignment(
 p_workspace_id text,p_campaign_id text,p_requester_assignment_id uuid,p_volunteer_assignment_id uuid,
 p_manager_assignment_id uuid,p_proposal_id uuid,p_reason text,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_r public.voiceup_role_assignments%rowtype;
 v_v public.voiceup_role_assignments%rowtype; v_m public.voiceup_role_assignments%rowtype; v_kind text;
begin
  select * into v_r from public.voiceup_role_assignments where assignment_id=p_requester_assignment_id and account_id=v_actor and status='active' for share;
  select * into v_v from public.voiceup_role_assignments where assignment_id=p_volunteer_assignment_id and status='active' for share;
  select * into v_m from public.voiceup_role_assignments where assignment_id=p_manager_assignment_id and status='active' for share;
  if v_actor is null or v_r.assignment_id is null or v_v.assignment_id is null or v_m.assignment_id is null or v_v.role_id<>'volunteer' or v_m.role_id<>'coordinator'
    or v_r.workspace_id<>p_workspace_id or v_r.campaign_id<>p_campaign_id or v_r.tenant_id<>v_v.tenant_id or v_m.tenant_id<>v_v.tenant_id or v_v.account_id=v_m.account_id or v_v.workspace_id<>p_workspace_id or v_v.campaign_id<>p_campaign_id
    or v_m.workspace_id<>p_workspace_id or v_m.campaign_id<>p_campaign_id or not public.voiceup_organise_path_contains(v_m.jurisdiction_path,v_v.jurisdiction_path)
    or length(btrim(coalesce(p_reason,'')))=0 then raise exception using errcode='42501',message='organise_reporting_proposal_forbidden'; end if;
  if v_r.role_id='coordinator' and v_r.assignment_id=v_m.assignment_id and public.voiceup_organise_path_contains(v_r.jurisdiction_path,v_v.jurisdiction_path) then
    v_kind:='coordinator_assignment_request';
  elsif v_r.role_id='coordinator' and cardinality(v_r.jurisdiction_path)<cardinality(v_m.jurisdiction_path)
    and public.voiceup_organise_path_contains(v_r.jurisdiction_path,v_m.jurisdiction_path)
    and public.voiceup_organise_path_contains(v_r.jurisdiction_path,v_v.jurisdiction_path) then v_kind:='higher_coordinator_proposal';
  elsif v_r.role_id='volunteer' and v_r.assignment_id=v_v.assignment_id and exists(
    select 1 from public.voiceup_role_reporting_relationships x where x.volunteer_assignment_id=v_v.assignment_id and x.status='active'
  ) then v_kind:='volunteer_reassignment_request';
  else raise exception using errcode='42501',message='organise_reporting_proposal_requester_forbidden'; end if;
  insert into public.voiceup_role_reporting_proposals(proposal_id,tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
    proposal_kind,volunteer_assignment_id,proposed_manager_assignment_id,requester_account_id,requester_assignment_id,status,reason)
  values(p_proposal_id,p_workspace_id,p_workspace_id,p_campaign_id,v_v.jurisdiction_id,v_v.jurisdiction_path,v_kind,v_v.assignment_id,
    v_m.assignment_id,v_actor,v_r.assignment_id,'pending',btrim(p_reason));
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,v_actor,'role.reporting_assignment.proposed','proposal',p_proposal_id,
    jsonb_build_object('kind',v_kind,'volunteerAssignmentId',v_v.assignment_id,'managerAssignmentId',v_m.assignment_id));
  return p_proposal_id;
end $$;

create or replace function public.voiceup_decide_role_reporting_assignment(
 p_proposal_id uuid,p_expected_proposal_version integer,p_expected_volunteer_version integer,p_expected_manager_version integer,
 p_decision text,p_relationship_id uuid,p_reason text,p_operation_id uuid
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_p public.voiceup_role_reporting_proposals%rowtype; v_rel uuid;
begin
  select * into v_p from public.voiceup_role_reporting_proposals where proposal_id=p_proposal_id for update;
  if not found then raise exception using errcode='P0002',message='organise_reporting_proposal_not_found'; end if;
  if v_actor is null or not public.voiceup_organise_can_review(v_p.workspace_id,v_p.campaign_id) or v_actor=v_p.requester_account_id then
    raise exception using errcode='42501',message='organise_reporting_independent_approval_required'; end if;
  if v_p.version is distinct from p_expected_proposal_version then raise exception using errcode='40001',message='organise_reporting_proposal_stale'; end if;
  if v_p.status<>'pending' or p_decision not in ('approved','rejected') or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='22023',message='organise_reporting_decision_invalid'; end if;
  if p_decision='approved' then
    if p_relationship_id is null then raise exception using errcode='22023',message='organise_reporting_relationship_id_required'; end if;
    v_rel:=public.voiceup_organise_apply_reporting_relationship(v_p.workspace_id,v_p.campaign_id,v_p.volunteer_assignment_id,
      p_expected_volunteer_version,v_p.proposed_manager_assignment_id,p_expected_manager_version,p_relationship_id,v_actor,false);
  end if;
  update public.voiceup_role_reporting_proposals set status=p_decision,decided_at=statement_timestamp(),decided_by=v_actor,
    decision_reason=btrim(p_reason),relationship_id=v_rel,version=version+1 where proposal_id=v_p.proposal_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_p.tenant_id,v_p.workspace_id,v_p.campaign_id,v_actor,'role.reporting_assignment.'||p_decision,'proposal',v_p.proposal_id,
    jsonb_build_object('relationshipId',v_rel,'reason',btrim(p_reason)));
end $$;

revoke all on function public.voiceup_get_role_management_snapshot(text,text),
 public.voiceup_create_role_invitation(text,text,text,uuid,text,text[],text,timestamptz,uuid),
 public.voiceup_accept_role_invitation(uuid,text,integer,uuid),public.voiceup_revoke_role_invitation(uuid,integer,text,uuid),
 public.voiceup_submit_role_application(uuid,uuid,uuid),
 public.voiceup_decide_role_application(uuid,integer,text,text,uuid,uuid,uuid),
 public.voiceup_assign_role_reporting_manager(text,text,uuid,integer,uuid,integer,uuid,text,uuid),
 public.voiceup_request_role_reporting_assignment(text,text,uuid,uuid,uuid,uuid,text,uuid),
 public.voiceup_decide_role_reporting_assignment(uuid,integer,integer,integer,text,uuid,text,uuid)
 from public,anon;
grant execute on function public.voiceup_get_role_management_snapshot(text,text),
 public.voiceup_create_role_invitation(text,text,text,uuid,text,text[],text,timestamptz,uuid),
 public.voiceup_accept_role_invitation(uuid,text,integer,uuid),public.voiceup_revoke_role_invitation(uuid,integer,text,uuid),
 public.voiceup_submit_role_application(uuid,uuid,uuid),
 public.voiceup_decide_role_application(uuid,integer,text,text,uuid,uuid,uuid),
 public.voiceup_assign_role_reporting_manager(text,text,uuid,integer,uuid,integer,uuid,text,uuid),
 public.voiceup_request_role_reporting_assignment(text,text,uuid,uuid,uuid,uuid,text,uuid),
 public.voiceup_decide_role_reporting_assignment(uuid,integer,integer,integer,text,uuid,text,uuid)
 to authenticated;

commit;
