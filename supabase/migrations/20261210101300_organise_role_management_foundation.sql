-- ORGANISE role-management persistence foundation.
-- Prepared after the reserved CP2 20261210100000..20261210101200 sequence.
-- Additive only; execution requires the controlled CP2 migration handoff.
begin;

create extension if not exists pgcrypto;

create or replace function public.voiceup_organise_current_account_id()
returns uuid language sql stable security definer set search_path=pg_catalog,public as $$
  select account_id from public.voiceup_accounts where auth_user_id=auth.uid() and status='active'
$$;
revoke all on function public.voiceup_organise_current_account_id() from public,anon;
grant execute on function public.voiceup_organise_current_account_id() to authenticated,service_role;

create or replace function public.voiceup_organise_can_review(p_workspace_id text,p_campaign_id text)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select auth.uid() is not null and coalesce(
    public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id)
      in ('platform_owner','workspace_admin','campaign_admin'),false)
$$;
revoke all on function public.voiceup_organise_can_review(text,text) from public,anon;
grant execute on function public.voiceup_organise_can_review(text,text) to authenticated,service_role;

create table public.voiceup_role_policies (
  policy_id text not null,
  version integer not null check(version>0),
  schema_version integer not null default 1 check(schema_version=1),
  configuration jsonb not null check(jsonb_typeof(configuration)='object'),
  effective_from timestamptz not null,
  active boolean not null default false,
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key(policy_id,version)
);
create unique index voiceup_role_policies_one_active_idx on public.voiceup_role_policies(policy_id) where active;

insert into public.voiceup_role_policies(policy_id,version,configuration,effective_from,active)
values('campaignos-organise',1,jsonb_build_object(
  'requiredApprovals',1,'reviewSlaDays',7,'applicationExpiryDays',30,
  'rejectionCooldownDays',7,'invitationSubmissionWindowDays',30,
  'volunteerQualifiedReferralThreshold',3,'coordinatorQualifiedVolunteerThreshold',3,
  'automatedRetentionDeletion',false,'policiesApprovedThrough',17
),'2026-12-10T00:00:00Z',true)
on conflict(policy_id,version) do nothing;

create table public.voiceup_role_invitations (
  invitation_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  role_id text not null check(length(btrim(role_id))>0),
  inviter_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  intended_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  token_hash text not null unique check(length(token_hash)>=32),
  status text not null default 'pending' check(status in ('pending','accepted','declined','cancelled','expired','revoked')),
  policy_id text not null,
  policy_version integer not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check(expires_at>created_at),
  accepted_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  revocation_reason text,
  consumed_by_application_id uuid,
  version integer not null default 1 check(version>0),
  foreign key(policy_id,policy_version) references public.voiceup_role_policies(policy_id,version) on delete restrict,
  constraint voiceup_role_invitation_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_invitation_acceptance check(accepted_at is null or accepted_at<expires_at)
);
create unique index voiceup_role_invitation_active_recipient_idx on public.voiceup_role_invitations(
  tenant_id,workspace_id,campaign_id,jurisdiction_id,role_id,intended_account_id
) where status in ('pending','accepted') and consumed_by_application_id is null;
create index voiceup_role_invitation_scope_idx on public.voiceup_role_invitations(workspace_id,campaign_id,status,created_at desc);

create table public.voiceup_role_eligibility_snapshots (
  eligibility_snapshot_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_id text not null,
  policy_id text not null,
  policy_version integer not null,
  profile_complete boolean not null,
  qualification_count integer not null check(qualification_count>=0),
  qualification_required integer not null check(qualification_required>0),
  invitation_id uuid references public.voiceup_role_invitations(invitation_id) on delete restrict,
  evidence jsonb not null default '[]'::jsonb check(jsonb_typeof(evidence)='array'),
  eligible boolean not null,
  evaluated_at timestamptz not null default now(),
  valid_until timestamptz not null,
  evaluator text not null check(evaluator in ('authoritative_server','decision_revalidation')),
  foreign key(policy_id,policy_version) references public.voiceup_role_policies(policy_id,version) on delete restrict,
  constraint voiceup_role_eligibility_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_eligibility_window check(valid_until>evaluated_at),
  constraint voiceup_role_eligibility_result check(not eligible or profile_complete)
);
create index voiceup_role_eligibility_account_idx on public.voiceup_role_eligibility_snapshots(
  workspace_id,campaign_id,account_id,role_id,evaluated_at desc
);

create table public.voiceup_role_applications (
  application_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  applicant_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_id text not null,
  status text not null default 'submitted' check(status in (
    'submitted','under_review','more_information_required','approved','rejected','withdrawn','cancelled','expired'
  )),
  policy_id text not null,
  policy_version integer not null,
  invitation_id uuid references public.voiceup_role_invitations(invitation_id) on delete restrict,
  eligibility_snapshot_id uuid not null references public.voiceup_role_eligibility_snapshots(eligibility_snapshot_id) on delete restrict,
  submitted_at timestamptz not null default now(),
  review_due_at timestamptz not null,
  expires_at timestamptz not null,
  reviewed_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  reviewed_at timestamptz,
  decision_reason text,
  version integer not null default 1 check(version>0),
  foreign key(policy_id,policy_version) references public.voiceup_role_policies(policy_id,version) on delete restrict,
  constraint voiceup_role_application_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_application_windows check(review_due_at>submitted_at and expires_at>submitted_at)
);
alter table public.voiceup_role_invitations add constraint voiceup_role_invitation_consumed_application_fk
  foreign key(consumed_by_application_id) references public.voiceup_role_applications(application_id) on delete restrict;
create unique index voiceup_role_application_active_idx on public.voiceup_role_applications(
  tenant_id,workspace_id,campaign_id,jurisdiction_id,role_id,applicant_account_id
) where status in ('submitted','under_review','more_information_required');
create index voiceup_role_application_review_idx on public.voiceup_role_applications(workspace_id,campaign_id,status,review_due_at);

create table public.voiceup_role_approval_decisions (
  decision_id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.voiceup_role_applications(application_id) on delete restrict,
  reviewer_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  decision text not null check(decision in ('under_review','more_information_required','approved','rejected')),
  reason text not null check(length(btrim(reason))>0),
  eligibility_snapshot_id uuid references public.voiceup_role_eligibility_snapshots(eligibility_snapshot_id) on delete restrict,
  decided_at timestamptz not null default now()
);
create unique index voiceup_role_application_terminal_decision_idx
  on public.voiceup_role_approval_decisions(application_id) where decision in ('approved','rejected');

create table public.voiceup_role_assignments (
  assignment_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_id text not null,
  status text not null default 'active' check(status in ('active','suspended','revoked')),
  origin text not null check(origin in ('application','invitation','legacy')),
  application_id uuid references public.voiceup_role_applications(application_id) on delete restrict,
  reports_to_account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  approved_at timestamptz not null default now(),
  approved_by uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  revocation_reason text,
  version integer not null default 1 check(version>0),
  constraint voiceup_role_assignment_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_assignment_no_self_report check(reports_to_account_id is null or reports_to_account_id<>account_id)
);
create unique index voiceup_role_assignment_active_idx on public.voiceup_role_assignments(
  tenant_id,workspace_id,campaign_id,jurisdiction_id,role_id,account_id
) where status='active';
create index voiceup_role_assignment_scope_idx on public.voiceup_role_assignments(workspace_id,campaign_id,role_id,status);

create table public.voiceup_role_reporting_relationships (
  relationship_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  manager_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  manager_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  volunteer_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  volunteer_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  status text not null default 'active' check(status in ('active','revoked')),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  version integer not null default 1 check(version>0),
  constraint voiceup_role_relationship_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_relationship_no_self check(manager_account_id<>volunteer_account_id and manager_assignment_id<>volunteer_assignment_id)
);
create unique index voiceup_role_relationship_active_volunteer_idx
  on public.voiceup_role_reporting_relationships(volunteer_assignment_id) where status='active';
create index voiceup_role_relationship_manager_idx
  on public.voiceup_role_reporting_relationships(workspace_id,campaign_id,manager_assignment_id) where status='active';

create table public.voiceup_role_reporting_proposals (
  proposal_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  proposal_kind text not null check(proposal_kind in (
    'coordinator_assignment_request','higher_coordinator_proposal','volunteer_reassignment_request'
  )),
  volunteer_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  proposed_manager_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  requester_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  requester_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  status text not null default 'pending' check(status in ('pending','approved','rejected','cancelled')),
  reason text not null check(length(btrim(reason))>0),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  decision_reason text,
  relationship_id uuid references public.voiceup_role_reporting_relationships(relationship_id) on delete restrict,
  version integer not null default 1 check(version>0),
  constraint voiceup_role_proposal_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_proposal_no_self_assignment check(volunteer_assignment_id<>proposed_manager_assignment_id)
);
create index voiceup_role_proposal_queue_idx on public.voiceup_role_reporting_proposals(workspace_id,campaign_id,status,created_at);

create table public.voiceup_role_audit (
  audit_id bigint generated always as identity primary key,
  operation_id uuid not null,
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  actor_account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  action text not null,
  subject_type text not null,
  subject_id uuid not null,
  metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object'),
  occurred_at timestamptz not null default now(),
  constraint voiceup_role_audit_tenant_scope check(tenant_id=workspace_id),
  unique(operation_id,action,subject_type,subject_id)
);
create index voiceup_role_audit_scope_idx on public.voiceup_role_audit(workspace_id,campaign_id,occurred_at desc);

alter table public.voiceup_role_policies enable row level security;
alter table public.voiceup_role_invitations enable row level security;
alter table public.voiceup_role_eligibility_snapshots enable row level security;
alter table public.voiceup_role_applications enable row level security;
alter table public.voiceup_role_approval_decisions enable row level security;
alter table public.voiceup_role_assignments enable row level security;
alter table public.voiceup_role_reporting_relationships enable row level security;
alter table public.voiceup_role_reporting_proposals enable row level security;
alter table public.voiceup_role_audit enable row level security;

revoke all on public.voiceup_role_policies,public.voiceup_role_invitations,
  public.voiceup_role_eligibility_snapshots,public.voiceup_role_applications,
  public.voiceup_role_approval_decisions,public.voiceup_role_assignments,
  public.voiceup_role_reporting_relationships,public.voiceup_role_reporting_proposals,
  public.voiceup_role_audit from public,anon,authenticated;
grant select,insert,update on public.voiceup_role_policies,public.voiceup_role_invitations,
  public.voiceup_role_eligibility_snapshots,public.voiceup_role_applications,
  public.voiceup_role_approval_decisions,public.voiceup_role_assignments,
  public.voiceup_role_reporting_relationships,public.voiceup_role_reporting_proposals,
  public.voiceup_role_audit to service_role;
grant usage,select on sequence public.voiceup_role_audit_audit_id_seq to service_role;
grant select on public.voiceup_role_policies,
  public.voiceup_role_eligibility_snapshots,public.voiceup_role_applications,
  public.voiceup_role_approval_decisions,public.voiceup_role_assignments,
  public.voiceup_role_reporting_relationships,public.voiceup_role_reporting_proposals to authenticated;

create policy voiceup_role_policy_authenticated_read on public.voiceup_role_policies for select to authenticated using(active);
create policy voiceup_role_invitation_scoped_read on public.voiceup_role_invitations for select to authenticated using(
  intended_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_eligibility_owner_read on public.voiceup_role_eligibility_snapshots for select to authenticated using(
  account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_application_scoped_read on public.voiceup_role_applications for select to authenticated using(
  applicant_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_decision_scoped_read on public.voiceup_role_approval_decisions for select to authenticated using(exists(
  select 1 from public.voiceup_role_applications a where a.application_id=voiceup_role_approval_decisions.application_id and
   (a.applicant_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(a.workspace_id,a.campaign_id))));
create policy voiceup_role_assignment_scoped_read on public.voiceup_role_assignments for select to authenticated using(
  account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_relationship_scoped_read on public.voiceup_role_reporting_relationships for select to authenticated using(
  volunteer_account_id=public.voiceup_organise_current_account_id() or manager_account_id=public.voiceup_organise_current_account_id()
  or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_proposal_scoped_read on public.voiceup_role_reporting_proposals for select to authenticated using(
  requester_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));

create table public.voiceup_role_notification_events (
  notification_id uuid primary key default gen_random_uuid(),
  operation_id uuid not null,
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  recipient_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  event_kind text not null,
  subject_id uuid not null,
  channel text not null default 'in_app' check(channel='in_app'),
  created_at timestamptz not null default now(),
  constraint voiceup_role_notification_scope check(tenant_id=workspace_id),
  unique(operation_id,event_kind,subject_id,recipient_account_id,channel)
);

alter table public.voiceup_role_notification_events
  enable row level security;

revoke all on public.voiceup_role_notification_events
  from public,anon,authenticated;

grant select on public.voiceup_role_notification_events
  to authenticated;

create policy voiceup_role_notification_recipient_read
  on public.voiceup_role_notification_events
  for select to authenticated
  using (
    recipient_account_id=public.voiceup_organise_current_account_id()
  );

create index voiceup_role_notification_recipient_idx
  on public.voiceup_role_notification_events
  (recipient_account_id,workspace_id,campaign_id,created_at desc);

commit;
