-- Operational planning uses the existing account, Organise and canonical location contracts.
begin;

create table public.voiceup_campaign_plan_work (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  location_reference jsonb not null,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  target integer not null check (target > 0),
  progress integer not null default 0 check (progress between 0 and target),
  starts_on date not null,
  due_on date not null check (due_on >= starts_on),
  revision integer not null default 1,
  updated_at timestamptz not null default clock_timestamp()
);
create index voiceup_campaign_plan_work_scope_idx
  on public.voiceup_campaign_plan_work (workspace_id, campaign_id, due_on, id);

create table public.voiceup_campaign_plan_work_history (
  work_id uuid not null references public.voiceup_campaign_plan_work(id) on delete restrict,
  revision integer not null,
  actor_user_id uuid not null,
  snapshot jsonb not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(work_id, revision)
);
alter table public.voiceup_campaign_plan_work enable row level security;
alter table public.voiceup_campaign_plan_work_history enable row level security;
revoke all on public.voiceup_campaign_plan_work, public.voiceup_campaign_plan_work_history from public, anon, authenticated;

-- Match a server-issued Organise path against the ordered canonical hierarchy.
-- Never use browser-submitted labels to decide membership of the hierarchy.
create function public.voiceup_plan_assignment_covers(p_path text[], p_location jsonb)
returns boolean language sql immutable set search_path=pg_catalog as $$
  with nodes as (
    select array_agg(lower(n.value->>'canonicalNodeId') order by n.ordinality) ids,
           array_agg(lower(n.value->>'labelSnapshot') order by n.ordinality) labels
    from jsonb_array_elements((p_location->'lineageSnapshot') || jsonb_build_array(p_location))
      with ordinality n(value, ordinality)
  ), normal as (
    select array(select lower(btrim(seg)) from unnest(p_path) seg) path
  ), hierarchy as (
    select ids, labels,
      case when p_location->>'sourceDataset'='india-lgd' and labels[1] <> 'india'
        then array['india'] || labels else labels end local_labels
    from nodes
  )
  select coalesce(cardinality(path)>0 and not exists(select 1 from unnest(path) seg where seg is null or seg='') and (
    path=ids[1:cardinality(path)] or path=labels[1:cardinality(path)] or (
      p_location->>'sourceDataset'='india-lgd'
      and (case when path[1]='in' then array['india'] || path[2:cardinality(path)] else path end)
        =local_labels[1:cardinality(path)]
    )),false)
  from normal cross join hierarchy
$$;

create function public.voiceup_plan_work_location(p_workspace_id text, p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_input jsonb;
begin
  select c.value->'locationReference' into v_input
  from public.voiceup_campaign_identity_registry r
  join public.voiceup_workspaces w on w.id=r.workspace_id
  cross join lateral jsonb_array_elements(w.data->'campaigns') c
  where r.workspace_id=p_workspace_id and r.campaign_id=p_campaign_id and c.value->>'id'=p_campaign_id;
  if v_input is null then return null; end if;
  return public.voiceup_validate_persisted_location_reference_v1(v_input);
exception when invalid_parameter_value then return null;
end
$$;

create function public.voiceup_read_campaign_plan_work(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  v_actor uuid:=auth.uid();
  v_manage boolean;
  v_location jsonb;
  v_rows jsonb;
  v_people jsonb;
begin
  if v_actor is null then raise exception using errcode='42501', message='plan_access_required'; end if;
  v_manage:=coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin','campaign_admin'),false);
  if not v_manage and not exists (
    select 1 from public.voiceup_role_assignments r join public.voiceup_accounts a using(account_id)
    where r.workspace_id=p_workspace_id and r.tenant_id=p_workspace_id and r.campaign_id=p_campaign_id
      and r.status='active' and r.revoked_at is null and a.status='active' and a.auth_user_id=v_actor
  ) then raise exception using errcode='42501', message='plan_access_required'; end if;
  v_location:=public.voiceup_plan_work_location(p_workspace_id,p_campaign_id);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'assignmentId',p.assignment_id,'title',p.title,'target',p.target,'progress',p.progress,
    'startsOn',p.starts_on,'dueOn',p.due_on,'revision',p.revision,
    'location',p.location_reference->>'labelSnapshot',
    'responsible',coalesce(nullif(left(u.raw_user_meta_data->>'full_name',100),''),left(a.account_id::text,8)),
    'status',case when p.progress=p.target then 'complete' when current_date>p.due_on then 'overdue'
      when current_date<p.starts_on then 'scheduled' else 'active' end,
    'canReport',r.status='active' and r.revoked_at is null and a.status='active' and
      (v_manage or a.auth_user_id=v_actor) and coalesce(
        public.voiceup_cp2_jurisdiction_covers(p.location_reference,v_location)
        and public.voiceup_cp2_jurisdiction_covers(v_location,p.location_reference)
        and public.voiceup_plan_assignment_covers(r.jurisdiction_path,v_location),false)
  ) order by p.due_on,p.id),'[]'::jsonb)
  into v_rows
  from public.voiceup_campaign_plan_work p
  join public.voiceup_role_assignments r on r.assignment_id=p.assignment_id and r.workspace_id=p.workspace_id and r.campaign_id=p.campaign_id
  join public.voiceup_accounts a on a.account_id=r.account_id
  join auth.users u on u.id=a.auth_user_id and u.deleted_at is null
  where p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id
    and (v_manage or (r.status='active' and r.revoked_at is null and a.status='active' and a.auth_user_id=v_actor
      and public.voiceup_cp2_jurisdiction_covers(p.location_reference,v_location)
      and public.voiceup_cp2_jurisdiction_covers(v_location,p.location_reference)
      and public.voiceup_plan_assignment_covers(r.jurisdiction_path,v_location)));
  if v_manage and v_location is not null then
    select coalesce(jsonb_agg(jsonb_build_object('id',r.assignment_id,'role',r.role_id,
      'label',coalesce(nullif(left(u.raw_user_meta_data->>'full_name',100),''),left(a.account_id::text,8))) order by r.assignment_id),'[]'::jsonb)
    into v_people
    from public.voiceup_role_assignments r join public.voiceup_accounts a using(account_id)
    join auth.users u on u.id=a.auth_user_id and u.deleted_at is null
    where r.workspace_id=p_workspace_id and r.tenant_id=p_workspace_id and r.campaign_id=p_campaign_id
      and r.status='active' and r.revoked_at is null and a.status='active'
      and public.voiceup_plan_assignment_covers(r.jurisdiction_path,v_location);
  end if;
  return jsonb_build_object('canManage',v_manage,'location',v_location->>'labelSnapshot','assignees',coalesce(v_people,'[]'::jsonb),'work',v_rows);
end
$$;

create function public.voiceup_save_campaign_plan_work(
  p_workspace_id text,p_campaign_id text,p_id uuid,p_create_id uuid,p_revision integer,p_assignment_id uuid,
  p_title text,p_target integer,p_progress integer,p_starts_on date,p_due_on date
)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_actor uuid:=auth.uid();
  v_manage boolean;
  v_assignment uuid;
  v_assignee uuid;
  v_path text[];
  v_location jsonb;
  v_work public.voiceup_campaign_plan_work;
begin
  if v_actor is null then raise exception using errcode='42501',message='plan_access_required'; end if;
  v_manage:=coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin','campaign_admin'),false);
  perform 1 from public.voiceup_workspaces where id=p_workspace_id for share;
  if p_id is not null then
    select * into v_work from public.voiceup_campaign_plan_work
    where id=p_id and workspace_id=p_workspace_id and campaign_id=p_campaign_id for update;
    if not found then raise exception using errcode='42501',message='plan_access_required'; end if;
  elsif not v_manage then raise exception using errcode='42501',message='plan_access_required';
  end if;
  v_assignment:=case when v_manage then coalesce(p_assignment_id,v_work.assignment_id) else v_work.assignment_id end;
  select a.auth_user_id,r.jurisdiction_path into v_assignee,v_path
  from public.voiceup_role_assignments r join public.voiceup_accounts a using(account_id)
  join auth.users u on u.id=a.auth_user_id and u.deleted_at is null
  where r.assignment_id=v_assignment and r.workspace_id=p_workspace_id and r.tenant_id=p_workspace_id
    and r.campaign_id=p_campaign_id and r.status='active' and r.revoked_at is null and a.status='active'
  for share of r,a;
  if not found or (not v_manage and v_actor is distinct from v_assignee) then
    raise exception using errcode='42501',message='plan_assignment_unavailable';
  end if;
  if p_id is not null and v_work.revision is distinct from p_revision then
    raise exception using errcode='40001',message='plan_revision_changed';
  end if;
  v_location:=public.voiceup_plan_work_location(p_workspace_id,p_campaign_id);
  if v_location is null or not public.voiceup_plan_assignment_covers(v_path,v_location) then
    raise exception using errcode='22023',message='plan_jurisdiction_unavailable';
  end if;
  if p_id is null then
    if p_create_id is null then raise exception using errcode='22023',message='plan_request_id_required'; end if;
    insert into public.voiceup_campaign_plan_work(id,workspace_id,campaign_id,assignment_id,location_reference,title,target,starts_on,due_on)
    values(p_create_id,p_workspace_id,p_campaign_id,v_assignment,v_location,btrim(p_title),p_target,p_starts_on,p_due_on)
    on conflict(id) do nothing
    returning * into v_work;
    if not found then
      if exists (
        select 1 from public.voiceup_campaign_plan_work w
        join public.voiceup_campaign_plan_work_history h on h.work_id=w.id and h.revision=1
        where w.id=p_create_id and w.workspace_id=p_workspace_id and w.campaign_id=p_campaign_id
          and h.actor_user_id=v_actor
          and h.snapshot->>'assignment_id'=v_assignment::text and h.snapshot->>'title'=btrim(p_title)
          and (h.snapshot->>'target')::integer=p_target
          and (h.snapshot->>'starts_on')::date=p_starts_on and (h.snapshot->>'due_on')::date=p_due_on
      ) then return p_create_id; end if;
      raise exception using errcode='40001',message='plan_request_conflict';
    end if;
  elsif p_progress is not null and p_assignment_id is null then
    if not (public.voiceup_cp2_jurisdiction_covers(v_work.location_reference,v_location)
      and public.voiceup_cp2_jurisdiction_covers(v_location,v_work.location_reference)) then
      raise exception using errcode='22023',message='plan_jurisdiction_unavailable';
    end if;
    update public.voiceup_campaign_plan_work set progress=p_progress, revision=revision+1,updated_at=clock_timestamp()
    where id=v_work.id returning * into v_work;
  elsif v_manage and p_assignment_id is not null and p_progress is null then
    update public.voiceup_campaign_plan_work set assignment_id=v_assignment, location_reference=v_location,
      revision=revision+1,updated_at=clock_timestamp()
    where id=v_work.id returning * into v_work;
  else raise exception using errcode='42501',message='plan_access_required';
  end if;
  insert into public.voiceup_campaign_plan_work_history(work_id,revision,actor_user_id,snapshot)
  values(v_work.id,v_work.revision,v_actor,to_jsonb(v_work));
  return v_work.id;
end
$$;

revoke all on function public.voiceup_plan_assignment_covers(text[],jsonb),
  public.voiceup_plan_work_location(text,text),
  public.voiceup_read_campaign_plan_work(text,text),
  public.voiceup_save_campaign_plan_work(text,text,uuid,uuid,integer,uuid,text,integer,integer,date,date)
from public,anon,authenticated;
grant execute on function public.voiceup_read_campaign_plan_work(text,text),
  public.voiceup_save_campaign_plan_work(text,text,uuid,uuid,integer,uuid,text,integer,integer,date,date)
to authenticated;
commit;

