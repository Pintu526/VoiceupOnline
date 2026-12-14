-- VoiceUp Business OS & CampaignOS Forward Remediation Migration
-- Strictly additive/corrective forward migration after 20261212030000_security_and_governance_remediation.sql.
-- Closes: R14 (Notification policy authorization), R15 (Coordinator Network campaign isolation & RLS),
-- R16 (Authoritative Organise qualification & self/unrelated exclusion),
-- R17 (Policy 17 bound-application invitation bypass preservation),
-- R04 (Complete runtime enforcement across communication, AI, geography, security),
-- R07 (Real persisted business effects & reversals for Act commands & undo).
-- NOT EXECUTED automatically; requires controlled migration execution authorization.
begin;

-- ============================================================================
-- R14: Notification Policy Access & Mutation Authorization (expiry, revocation, jurisdiction)
-- ============================================================================
create or replace function public.voiceup_save_notification_policy_v1(
  p_actor_user_id uuid,
  p_workspace_id text,
  p_campaign_id text,
  p_event_type text,
  p_channel text,
  p_enabled boolean,
  p_template_key text,
  p_configuration jsonb,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_platform boolean;
  v_role text;
  v_count bigint;
  v_result jsonb;
  v_assignment public.workspace_resource_members%rowtype;
  v_campaign_loc jsonb;
  v_ws_data jsonb;
begin
  if p_actor_user_id is null then
    raise exception 'notification_authentication_required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.voiceup_campaign_identity_registry
    where workspace_id = p_workspace_id
      and campaign_id = p_campaign_id
  ) then
    raise exception 'notification_access_denied' using errcode = '42501';
  end if;

  select (
    exists (
      select 1 from public.voiceup_workspace_members
      where user_id = p_actor_user_id and role = 'platform_owner' and active = true
    ) or exists (
      select 1 from public.organization_members
      where user_id = p_actor_user_id and role = 'platform_owner'
    )
  ) into v_platform;

  if not v_platform then
    select count(*), min(role::text)
    into v_count, v_role
    from public.voiceup_workspace_members
    where workspace_id = p_workspace_id
      and user_id = p_actor_user_id
      and active = true;

    if v_count <> 1 or v_role not in ('workspace_admin', 'campaign_admin') then
      raise exception 'notification_access_denied' using errcode = '42501';
    end if;

    if v_role = 'campaign_admin' then
      -- R14: Enforce live active, non-revoked, non-expired, jurisdiction-covered campaign assignment under lock.
      select *
      into v_assignment
      from public.workspace_resource_members
      where workspace_id = p_workspace_id
        and user_id = p_actor_user_id
        and application_key = 'voiceup'
        and role = 'campaign_admin'
        and resource_type = 'campaign'
        and resource_id = p_campaign_id
        and active = true
        and revoked_at is null
        and (cp2_expires_at is null or cp2_expires_at > clock_timestamp())
      for share;

      if not found then
        raise exception 'notification_access_denied' using errcode = '42501';
      end if;

      if v_assignment.cp2_jurisdiction is not null then
        select data into v_ws_data from public.voiceup_workspaces where id = p_workspace_id;
        select c -> 'locationReference' into v_campaign_loc
        from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) c
        where c ->> 'id' = p_campaign_id
        limit 1;

        if not public.voiceup_cp2_jurisdiction_covers(v_assignment.cp2_jurisdiction, v_campaign_loc) then
          raise exception 'notification_access_denied' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;

  if p_event_type is null
     or p_event_type !~ '^[a-z][a-z0-9_.]{0,99}$'
     or p_channel is null
     or p_channel not in ('email', 'sms', 'whatsapp')
     or p_enabled is null
     or p_configuration is null
     or jsonb_typeof(p_configuration) <> 'object'
     or octet_length(p_configuration::text) > 16384
     or p_expected_revision is null
     or p_expected_revision < 0
     or (p_template_key is not null and p_template_key !~ '^[a-z][a-z0-9_]{0,99}$')
     or (p_enabled = true and p_template_key is null) then
    raise exception 'notification_invalid_policy' using errcode = '22023';
  end if;

  if p_expected_revision = 0 then
    insert into public.voiceup_campaign_notification_policies as p (
      workspace_id, campaign_id, event_type, channel, enabled, template_key, configuration, revision, updated_by
    ) values (
      p_workspace_id, p_campaign_id, p_event_type, p_channel, p_enabled, p_template_key, p_configuration, 1, p_actor_user_id
    )
    on conflict (workspace_id, campaign_id, event_type, channel) do nothing
    returning to_jsonb(p) into v_result;
  else
    update public.voiceup_campaign_notification_policies as p
    set enabled = p_enabled,
        template_key = p_template_key,
        configuration = p_configuration,
        revision = p.revision + 1,
        updated_by = p_actor_user_id,
        updated_at = now()
    where p.workspace_id = p_workspace_id
      and p.campaign_id = p_campaign_id
      and p.event_type = p_event_type
      and p.channel = p_channel
      and p.revision = p_expected_revision
    returning to_jsonb(p) into v_result;
  end if;

  if v_result is null then
    raise exception 'notification_policy_revision_conflict' using errcode = '40001';
  end if;

  return v_result;
end;
$function$;

revoke all on function public.voiceup_save_notification_policy_v1(uuid, text, text, text, text, boolean, text, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.voiceup_save_notification_policy_v1(uuid, text, text, text, text, boolean, text, jsonb, bigint) to service_role;

-- ============================================================================
-- R15: Coordinator Network & Legacy Participation Request Campaign Isolation
-- ============================================================================
create or replace function public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select auth.uid() is not null and (
    public.voiceup_is_platform_admin()
    or exists (
      select 1
      from public.voiceup_workspace_members member
      where member.workspace_id = p_workspace_id
        and member.user_id = auth.uid()
        and member.active = true
        and member.role in ('platform_owner', 'workspace_admin')
    )
  );
$$;

create or replace function public.voiceup_can_access_coordinator_campaign(
  p_workspace_id text,
  p_campaign_id text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select
    public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id)
    or (
      nullif(btrim(coalesce(p_campaign_id, '')), '') is not null
      and exists (
        select 1
        from public.voiceup_workspace_members member
        join public.workspace_resource_members a
          on a.workspace_id = member.workspace_id
         and a.user_id = member.user_id
        where member.workspace_id = p_workspace_id
          and member.user_id = auth.uid()
          and member.active = true
          and member.role = 'campaign_admin'
          and a.application_key = 'voiceup'
          and a.resource_type = 'campaign'
          and a.role = 'campaign_admin'
          and a.resource_id = p_campaign_id
          and a.active = true
          and a.revoked_at is null
          and (a.cp2_expires_at is null or a.cp2_expires_at > clock_timestamp())
          and (
            a.cp2_jurisdiction is null
            or exists (
              select 1
              from public.voiceup_workspaces ws,
                lateral jsonb_array_elements(coalesce(ws.data -> 'campaigns', '[]'::jsonb)) camp
              where ws.id = p_workspace_id
                and camp ->> 'id' = p_campaign_id
                and public.voiceup_cp2_jurisdiction_covers(a.cp2_jurisdiction, camp -> 'locationReference')
            )
          )
      )
    );
$$;

create or replace function public.voiceup_can_access_coordinator_row(
  p_workspace_id text,
  p_coordinator_id uuid,
  p_require_manage boolean default false
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select
    public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id)
    or (
      p_coordinator_id is not null
      and exists (
        select 1
        from public.voiceup_coordinator_campaigns link
        where link.workspace_id = p_workspace_id
          and link.coordinator_id = p_coordinator_id
          and link.active = true
          and public.voiceup_can_access_coordinator_campaign(p_workspace_id, link.campaign_id)
      )
      and (
        not p_require_manage
        or not exists (
          -- Campaign-limited managers cannot mutate a coordinator linked to an unauthorized campaign Y
          select 1
          from public.voiceup_coordinator_campaigns other_link
          where other_link.workspace_id = p_workspace_id
            and other_link.coordinator_id = p_coordinator_id
            and other_link.active = true
            and not public.voiceup_can_access_coordinator_campaign(p_workspace_id, other_link.campaign_id)
        )
      )
    );
$$;

create or replace function public.voiceup_can_read_coordinator_network(target_workspace_id text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select
    public.voiceup_is_workspace_wide_coordinator_admin(target_workspace_id)
    or exists (
      select 1
      from public.voiceup_workspace_members member
      join public.workspace_resource_members a
        on a.workspace_id = member.workspace_id
       and a.user_id = member.user_id
      where member.workspace_id = target_workspace_id
        and member.user_id = auth.uid()
        and member.active = true
        and member.role = 'campaign_admin'
        and a.application_key = 'voiceup'
        and a.resource_type = 'campaign'
        and a.role = 'campaign_admin'
        and a.active = true
        and a.revoked_at is null
        and (a.cp2_expires_at is null or a.cp2_expires_at > clock_timestamp())
    );
$$;

create or replace function public.voiceup_can_manage_coordinator_network(target_workspace_id text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select public.voiceup_can_read_coordinator_network(target_workspace_id);
$$;

-- Tighten Coordinator Network RLS policies to per-campaign / per-coordinator scope (R15)
drop policy if exists "Coordinator network members read coordinators" on public.voiceup_coordinators;
create policy "Coordinator network members read coordinators"
  on public.voiceup_coordinators for select to authenticated
  using (public.voiceup_can_access_coordinator_row(workspace_id, id, false));

drop policy if exists "Coordinator network members read campaign links" on public.voiceup_coordinator_campaigns;
create policy "Coordinator network members read campaign links"
  on public.voiceup_coordinator_campaigns for select to authenticated
  using (public.voiceup_can_access_coordinator_campaign(workspace_id, campaign_id));

drop policy if exists "Coordinator network members read referrals" on public.voiceup_coordinator_referrals;
create policy "Coordinator network members read referrals"
  on public.voiceup_coordinator_referrals for select to authenticated
  using (
    public.voiceup_is_workspace_wide_coordinator_admin(workspace_id)
    or (
      public.voiceup_can_access_coordinator_row(workspace_id, referred_coordinator_id, false)
      and (inviter_coordinator_id is null or public.voiceup_can_access_coordinator_row(workspace_id, inviter_coordinator_id, false))
    )
  );

drop policy if exists "Coordinator network members read audit" on public.voiceup_coordinator_audit;
create policy "Coordinator network members read audit"
  on public.voiceup_coordinator_audit for select to authenticated
  using (
    public.voiceup_is_workspace_wide_coordinator_admin(workspace_id)
    or (coordinator_id is not null and public.voiceup_can_access_coordinator_row(workspace_id, coordinator_id, false))
  );

drop policy if exists "Coordinator network members read geographies" on public.voiceup_coordinator_geographies;
create policy "Coordinator network members read geographies"
  on public.voiceup_coordinator_geographies for select to authenticated
  using (
    public.voiceup_is_workspace_wide_coordinator_admin(workspace_id)
    or exists (
      select 1 from public.voiceup_coordinators c
      where c.workspace_id = voiceup_coordinator_geographies.workspace_id
        and c.geography_id = voiceup_coordinator_geographies.id
        and c.deleted_at is null
        and public.voiceup_can_access_coordinator_row(c.workspace_id, c.id, false)
    )
  );

-- Tighten Legacy Participation Request & Audit SELECT RLS (R15)
drop policy if exists "Participation requests workspace members read" on public.voiceup_participation_requests;
create policy "Participation requests workspace members read"
  on public.voiceup_participation_requests for select to authenticated
  using (
    resource_type = 'campaign'
    and public.voiceup_can_access_coordinator_campaign(workspace_id, resource_id)
  );

drop policy if exists "Participation request audit workspace members read" on public.voiceup_participation_request_audit;
create policy "Participation request audit workspace members read"
  on public.voiceup_participation_request_audit for select to authenticated
  using (
    exists (
      select 1 from public.voiceup_participation_requests req
      where req.id = voiceup_participation_request_audit.request_id
        and req.resource_type = 'campaign'
        and public.voiceup_can_access_coordinator_campaign(req.workspace_id, req.resource_id)
    )
  );

-- Scope get_voiceup_coordinator_network to caller's authorized campaigns (R15)
create or replace function public.get_voiceup_coordinator_network(p_workspace_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  v_wide boolean := public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id);
begin
  if not public.voiceup_can_read_coordinator_network(p_workspace_id) then
    raise exception 'Coordinator network access is not authorized.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'workspaceId', p_workspace_id,
    'canManage', public.voiceup_can_manage_coordinator_network(p_workspace_id),
    'coordinators', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', coordinator.id,
        'workspaceId', coordinator.workspace_id,
        'authUserId', coordinator.auth_user_id,
        'fullName', coordinator.full_name,
        'phone', coordinator.phone,
        'email', coordinator.email,
        'photoPath', coordinator.photo_path,
        'role', coordinator.role,
        'status', coordinator.status,
        'geographyId', coordinator.geography_id,
        'postalCode', coordinator.postal_code,
        'reportsToCoordinatorId', coordinator.reports_to_coordinator_id,
        'referralCode', coordinator.referral_code,
        'referredByCoordinatorId', coordinator.referred_by_coordinator_id,
        'mobileVerifiedAt', coordinator.mobile_verified_at,
        'notes', coordinator.notes,
        'version', coordinator.version,
        'createdAt', coordinator.created_at,
        'updatedAt', coordinator.updated_at
      ) order by coordinator.full_name)
      from public.voiceup_coordinators coordinator
      where coordinator.workspace_id = p_workspace_id
        and coordinator.deleted_at is null
        and (v_wide or public.voiceup_can_access_coordinator_row(p_workspace_id, coordinator.id, false))
    ), '[]'::jsonb),
    'geographies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', geography.id,
        'workspaceId', geography.workspace_id,
        'parentId', geography.parent_id,
        'level', geography.level,
        'name', geography.name,
        'path', geography.path,
        'depth', geography.depth
      ) order by geography.path)
      from public.voiceup_coordinator_geographies geography
      where geography.workspace_id = p_workspace_id
        and geography.active
        and (
          v_wide
          or exists (
            select 1 from public.voiceup_coordinators c
            where c.workspace_id = p_workspace_id
              and c.geography_id = geography.id
              and c.deleted_at is null
              and public.voiceup_can_access_coordinator_row(p_workspace_id, c.id, false)
          )
        )
    ), '[]'::jsonb),
    'campaignLinks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'coordinatorId', link.coordinator_id,
        'campaignId', link.campaign_id,
        'assignedAt', link.assigned_at
      ))
      from public.voiceup_coordinator_campaigns link
      where link.workspace_id = p_workspace_id
        and link.active
        and (v_wide or public.voiceup_can_access_coordinator_campaign(p_workspace_id, link.campaign_id))
    ), '[]'::jsonb),
    'referrals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', referral.id,
        'inviterCoordinatorId', referral.inviter_coordinator_id,
        'referredCoordinatorId', referral.referred_coordinator_id,
        'referralCode', referral.referral_code,
        'status', referral.status,
        'acceptedAt', referral.accepted_at
      ) order by referral.created_at desc)
      from public.voiceup_coordinator_referrals referral
      where referral.workspace_id = p_workspace_id
        and (
          v_wide
          or (
            public.voiceup_can_access_coordinator_row(p_workspace_id, referral.referred_coordinator_id, false)
            and (referral.inviter_coordinator_id is null or public.voiceup_can_access_coordinator_row(p_workspace_id, referral.inviter_coordinator_id, false))
          )
        )
    ), '[]'::jsonb),
    'activity', coalesce((
      select jsonb_agg(activity_row.payload order by activity_row.created_at desc)
      from (
        select audit.created_at, jsonb_build_object(
          'id', audit.id,
          'coordinatorId', audit.coordinator_id,
          'action', audit.action,
          'metadata', audit.metadata,
          'createdAt', audit.created_at
        ) as payload
        from public.voiceup_coordinator_audit audit
        where audit.workspace_id = p_workspace_id
          and (v_wide or (audit.coordinator_id is not null and public.voiceup_can_access_coordinator_row(p_workspace_id, audit.coordinator_id, false)))
        order by audit.created_at desc
        limit 200
      ) activity_row
    ), '[]'::jsonb)
  );
end;
$$;

-- Scope Coordinator Network Mutation RPCs to caller's authorized campaigns (R15)
create or replace function public.set_voiceup_coordinator_status(
  p_workspace_id text,
  p_coordinator_id uuid,
  p_status text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_id uuid := auth.uid();
  coordinator_record public.voiceup_coordinators%rowtype;
begin
  if actor_id is null or not public.voiceup_can_access_coordinator_row(p_workspace_id, p_coordinator_id, true) then
    raise exception 'Coordinator network management is not authorized.' using errcode = '42501';
  end if;
  if p_status not in ('invited', 'active', 'inactive', 'suspended') then
    raise exception 'Coordinator status is invalid.';
  end if;
  select * into coordinator_record from public.voiceup_coordinators
  where id = p_coordinator_id and workspace_id = p_workspace_id and deleted_at is null for update;
  if not found then raise exception 'Coordinator not found.'; end if;
  if coordinator_record.version <> p_expected_version then
    raise exception 'Coordinator changed since it was opened. Refresh and retry.';
  end if;
  if p_status = 'active' and coordinator_record.mobile_verified_at is null then
    raise exception 'Mobile verification is required before activation.';
  end if;
  update public.voiceup_coordinators
  set status = p_status, version = version + 1, updated_by = actor_id, updated_at = now()
  where id = p_coordinator_id;
  insert into public.voiceup_coordinator_audit (
    workspace_id, coordinator_id, actor_user_id, action, metadata
  ) values (
    p_workspace_id, p_coordinator_id, actor_id, 'coordinator.status_changed',
    jsonb_build_object('from', coordinator_record.status, 'to', p_status)
  );
  return jsonb_build_object('id', p_coordinator_id, 'version', coordinator_record.version + 1, 'status', p_status);
end;
$$;

create or replace function public.delete_voiceup_coordinator(
  p_workspace_id text,
  p_coordinator_id uuid,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_id uuid := auth.uid();
  coordinator_record public.voiceup_coordinators%rowtype;
begin
  if actor_id is null or not public.voiceup_can_access_coordinator_row(p_workspace_id, p_coordinator_id, true) then
    raise exception 'Coordinator network management is not authorized.' using errcode = '42501';
  end if;
  select * into coordinator_record from public.voiceup_coordinators
  where id = p_coordinator_id and workspace_id = p_workspace_id and deleted_at is null for update;
  if not found then raise exception 'Coordinator not found.'; end if;
  if coordinator_record.version <> p_expected_version then
    raise exception 'Coordinator changed since it was opened. Refresh and retry.';
  end if;
  if exists (
    select 1 from public.voiceup_coordinators child
    where child.reports_to_coordinator_id = p_coordinator_id and child.deleted_at is null
  ) then raise exception 'Reassign direct reports before deleting this coordinator.'; end if;
  update public.voiceup_coordinators
  set status = 'inactive', deleted_at = now(), version = version + 1, updated_by = actor_id, updated_at = now()
  where id = p_coordinator_id;
  update public.voiceup_coordinator_campaigns
  set active = false, revoked_at = now()
  where coordinator_id = p_coordinator_id and active;
  insert into public.voiceup_coordinator_audit (
    workspace_id, coordinator_id, actor_user_id, action, metadata
  ) values (p_workspace_id, p_coordinator_id, actor_id, 'coordinator.deleted', jsonb_build_object('role', coordinator_record.role));
  return jsonb_build_object('id', p_coordinator_id, 'deleted', true);
end;
$$;

create or replace function public.archive_voiceup_coordinator_geography(
  p_workspace_id text,
  p_geography_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare actor_id uuid := auth.uid();
begin
  -- Workspace-wide geography archive requires independent workspace-wide admin authority (R15).
  if actor_id is null or not public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id) then
    raise exception 'Coordinator network management is not authorized.' using errcode = '42501';
  end if;
  if exists (select 1 from public.voiceup_coordinators where geography_id = p_geography_id and deleted_at is null)
    or exists (select 1 from public.voiceup_coordinator_geographies where parent_id = p_geography_id and active) then
    raise exception 'Geography is in use and cannot be archived.';
  end if;
  update public.voiceup_coordinator_geographies
  set active = false, updated_at = now()
  where id = p_geography_id and workspace_id = p_workspace_id and active;
  if not found then raise exception 'Geography not found.'; end if;
  insert into public.voiceup_coordinator_audit (workspace_id, actor_user_id, action, metadata)
  values (p_workspace_id, actor_id, 'coordinator.geography_archived', jsonb_build_object('geographyId', p_geography_id));
  return jsonb_build_object('id', p_geography_id, 'archived', true);
end;
$$;

-- Enforce campaign scope on upsert_voiceup_coordinator by wrapping via preflight or checking p_campaign_ids & existing links
do $$
declare
  v_def text;
  v_marker text := 'if actor_id is null or not public.voiceup_can_manage_coordinator_network(p_workspace_id) then';
begin
  v_def := pg_get_functiondef('public.upsert_voiceup_coordinator(text,jsonb,jsonb,text[],text)'::regprocedure);
  if strpos(v_def, 'voiceup_is_workspace_wide_coordinator_admin') = 0 and strpos(v_def, v_marker) > 0 then
    v_def := replace(
      v_def,
      v_marker,
      'if actor_id is null or not public.voiceup_can_manage_coordinator_network(p_workspace_id) then raise exception ''Coordinator network management is not authorized.''; end if; '
      || 'if not public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id) then '
      || '  if coalesce(array_length(p_campaign_ids, 1), 0) = 0 then raise exception ''Campaign-scoped managers must link coordinators to an authorized campaign.'' using errcode = ''42501''; end if; '
      || '  if exists (select 1 from unnest(p_campaign_ids) cid where not public.voiceup_can_access_coordinator_campaign(p_workspace_id, cid)) then raise exception ''Coordinator campaign outside delegated authority.'' using errcode = ''42501''; end if; '
      || '  if nullif(p_coordinator ->> ''id'', '''') is not null and exists (select 1 from public.voiceup_coordinators ec where ec.id = (p_coordinator ->> ''id'')::uuid and ec.workspace_id = p_workspace_id and ec.deleted_at is null) and not public.voiceup_can_access_coordinator_row(p_workspace_id, (p_coordinator ->> ''id'')::uuid, true) then raise exception ''Coordinator outside delegated campaign scope.'' using errcode = ''42501''; end if; '
      || 'end if; if false then'
    );
    execute v_def;
  end if;
end $$;

revoke all on function
  public.voiceup_is_workspace_wide_coordinator_admin(text),
  public.voiceup_can_access_coordinator_campaign(text, text),
  public.voiceup_can_access_coordinator_row(text, uuid, boolean),
  public.voiceup_can_read_coordinator_network(text),
  public.voiceup_can_manage_coordinator_network(text),
  public.get_voiceup_coordinator_network(text),
  public.set_voiceup_coordinator_status(text, uuid, text, integer),
  public.delete_voiceup_coordinator(text, uuid, integer),
  public.archive_voiceup_coordinator_geography(text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_can_read_coordinator_network(text),
  public.voiceup_can_manage_coordinator_network(text),
  public.get_voiceup_coordinator_network(text),
  public.set_voiceup_coordinator_status(text, uuid, text, integer),
  public.delete_voiceup_coordinator(text, uuid, integer),
  public.archive_voiceup_coordinator_geography(text, uuid)
  to authenticated;

-- ============================================================================
-- R16 & R17: Authoritative Organise Qualification & Policy 17 Invitation Bypass
-- ============================================================================
drop function if exists public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid);

create or replace function public.voiceup_compute_role_eligibility_snapshot(
  p_workspace_id text,
  p_campaign_id text,
  p_role_id text,
  p_jurisdiction_id text,
  p_jurisdiction_path text[],
  p_invitation_id uuid default null,
  p_application_id uuid default null,
  p_target_account_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_caller_account uuid := public.voiceup_organise_current_account_id();
  v_account_id uuid;
  v_is_reviewer boolean := false;
  v_profile_complete boolean := false;
  v_has_verified_mobile boolean := false;
  v_has_campaign_consent boolean := false;
  v_has_active_volunteer boolean := false;
  v_policy public.voiceup_role_policies%rowtype;
  v_inv public.voiceup_role_invitations%rowtype;
  v_app public.voiceup_role_applications%rowtype;
  v_ws_data jsonb;
  v_campaign jsonb;
  v_required integer := 3;
  v_count integer := 0;
  v_eligible boolean := false;
  v_snapshot_id uuid;
  v_now timestamptz := statement_timestamp();
  v_valid_until timestamptz := v_now + interval '7 days';
  v_evidence jsonb := '[]'::jsonb;
  v_evaluator text := 'authoritative_server';
  v_effective_jur_id text;
  v_effective_jur_path text[];
  v_inv_valid boolean := false;
  v_submission_window_days integer := 30;
  v_target_auth_user uuid;
  v_target_phones text[];
begin
  if v_caller_account is null then
    raise exception using errcode = '42501', message = 'organise_account_required';
  end if;

  -- Only a reviewer for this workspace/campaign may evaluate another account (decision revalidation)
  if p_target_account_id is not null and p_target_account_id <> v_caller_account then
    v_is_reviewer := public.voiceup_organise_can_review(p_workspace_id, p_campaign_id);
    if not v_is_reviewer then
      raise exception using errcode = '42501', message = 'organise_reviewer_forbidden';
    end if;
    v_account_id := p_target_account_id;
    v_evaluator := 'decision_revalidation';
  else
    v_account_id := v_caller_account;
  end if;

  if p_role_id not in ('volunteer', 'coordinator') or cardinality(p_jurisdiction_path) = 0 then
    raise exception using errcode = '22023', message = 'organise_eligibility_scope_invalid';
  end if;

  -- Verify workspace & campaign existence cleanly
  select ws.data into v_ws_data from public.voiceup_workspaces ws where ws.id = p_workspace_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_workspace_not_found';
  end if;
  select c into v_campaign
  from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) c
  where c ->> 'id' = p_campaign_id
  limit 1;
  if v_campaign is null then
    raise exception using errcode = 'P0002', message = 'organise_campaign_not_found';
  end if;

  v_effective_jur_id := nullif(btrim(coalesce(p_jurisdiction_id, '')), '');
  v_effective_jur_path := p_jurisdiction_path;

  -- Verify canonical jurisdiction against campaign state/country when available
  if v_effective_jur_id is null
     or (nullif(btrim(coalesce(v_campaign ->> 'country', '')), '') is not null
         and v_effective_jur_path[1] <> btrim(v_campaign ->> 'country')
         and v_effective_jur_path[1] <> 'IN') then
    raise exception using errcode = '22023', message = 'organise_jurisdiction_scope_mismatch';
  end if;

  select * into v_policy
  from public.voiceup_role_policies
  where policy_id = 'campaignos-organise' and active
  limit 1;
  if not found then
    raise exception using errcode = '22023', message = 'organise_policy_missing';
  end if;

  -- Mandatory CP1 & Organise identity prerequisites: active account, complete profile,
  -- verified mobile identifier, and active campaign participation consent
  select a.profile_completion_status = 'complete', a.auth_user_id
  into v_profile_complete, v_target_auth_user
  from public.voiceup_accounts a
  where a.account_id = v_account_id and a.status = 'active';
  if not found then
    raise exception using errcode = '42501', message = 'organise_account_inactive';
  end if;

  select exists (
    select 1 from public.voiceup_account_identifiers ident
    where ident.account_id = v_account_id
      and ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
  ) into v_has_verified_mobile;

  select array_agg(public.voiceup_normalize_public_phone(ident.normalized_value))
  into v_target_phones
  from public.voiceup_account_identifiers ident
  where ident.account_id = v_account_id
    and ident.identifier_kind = 'phone'
    and ident.active = true;

  -- Require valid campaign supporter link / verified consented supporter participation in campaign
  select exists (
    select 1 from public.voiceup_account_supporter_links link
    join jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
      on signer ->> 'id' = link.supporter_id
    where link.account_id = v_account_id
      and link.workspace_id = p_workspace_id
      and link.campaign_id = p_campaign_id
      and signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and coalesce((signer ->> 'consentAccepted')::boolean, true) = true
  ) or exists (
    select 1 from public.voiceup_supporter_accounts sa
    join jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
      on signer ->> 'id' = sa.supporter_id
    where sa.auth_user_id = v_target_auth_user
      and sa.workspace_id = p_workspace_id
      and sa.campaign_id = p_campaign_id
      and signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and coalesce((signer ->> 'consentAccepted')::boolean, true) = true
  ) into v_has_campaign_consent;

  -- R17: Separate initial invitation acceptance/submission check from bound-application revalidation
  if p_invitation_id is not null then
    select * into v_inv
    from public.voiceup_role_invitations
    where invitation_id = p_invitation_id;

    if not found then
      raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
    end if;

    v_submission_window_days := coalesce(
      public.voiceup_organise_policy_days(v_inv.policy_id, v_inv.policy_version, 'invitationSubmissionWindowDays'),
      30
    );

    if p_application_id is not null then
      -- Bound application revalidation (Policy 17): preserves bypass after original invitation
      -- expires as long as the invitation was accepted before expiry, submitted within 30 days,
      -- not revoked, and belongs strictly to THIS non-expired bound application.
      select * into v_app
      from public.voiceup_role_applications
      where application_id = p_application_id;

      if not found
         or v_app.applicant_account_id <> v_account_id
         or v_app.workspace_id <> p_workspace_id
         or v_app.campaign_id <> p_campaign_id
         or v_app.role_id <> p_role_id
         or v_app.invitation_id is distinct from p_invitation_id
         or v_app.status not in ('submitted', 'under_review', 'more_information_required')
         or v_app.expires_at <= v_now
         or v_inv.revoked_at is not null
         or v_inv.status <> 'accepted'
         or v_inv.accepted_at is null
         or v_inv.accepted_at >= v_inv.expires_at
         or v_inv.consumed_by_application_id is distinct from v_app.application_id
         or v_inv.intended_account_id <> v_account_id
         or v_inv.workspace_id <> p_workspace_id
         or v_inv.campaign_id <> p_campaign_id
         or v_inv.role_id <> p_role_id
         or v_inv.jurisdiction_id <> v_effective_jur_id
         or v_inv.jurisdiction_path <> v_effective_jur_path
         or v_app.submitted_at > (v_inv.accepted_at + make_interval(days => v_submission_window_days)) then
        raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
      end if;
      v_inv_valid := true;
    else
      -- Initial pre-submission invitation admission: requires unconsumed & unexpired invitation
      if v_inv.intended_account_id <> v_account_id
         or v_inv.workspace_id <> p_workspace_id
         or v_inv.campaign_id <> p_campaign_id
         or v_inv.role_id <> p_role_id
         or v_inv.jurisdiction_id <> v_effective_jur_id
         or v_inv.jurisdiction_path <> v_effective_jur_path
         or v_inv.status <> 'accepted'
         or v_inv.revoked_at is not null
         or v_inv.consumed_by_application_id is not null
         or v_inv.accepted_at is null
         or v_inv.expires_at <= v_now
         or v_now > (v_inv.accepted_at + make_interval(days => v_submission_window_days)) then
        raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
      end if;
      v_inv_valid := true;
    end if;
  end if;

  v_required := coalesce(
    case p_role_id
      when 'volunteer' then (v_policy.configuration ->> 'volunteerQualifiedReferralThreshold')::integer
      else (v_policy.configuration ->> 'coordinatorQualifiedVolunteerThreshold')::integer
    end,
    3
  );

  if p_role_id = 'volunteer' then
    -- R16: Count DISTINCT verified direct referred supporter identities, excluding self-referrals & duplicates
    select count(distinct coalesce(
      nullif(signer ->> 'accountId', ''),
      nullif(public.voiceup_signer_phone_key(signer), ''),
      nullif(lower(btrim(signer ->> 'email')), ''),
      signer ->> 'id'
    ))::integer
    into v_count
    from jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
    where signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and coalesce((signer ->> 'consentAccepted')::boolean, true) = true
      and (
        signer ->> 'referredBy' = v_account_id::text
        or signer ->> 'referredBy' = coalesce(v_target_auth_user::text, '')
        or lower(coalesce(signer ->> 'referredByAccountId', '')) = v_account_id::text
      )
      -- Self-referral exclusion
      and lower(coalesce(signer ->> 'accountId', '')) <> v_account_id::text
      and lower(coalesce(signer ->> 'dependentAccountId', '')) <> v_account_id::text
      and (v_target_phones is null or not (public.voiceup_signer_phone_key(signer) = any(v_target_phones)));

    v_evidence := jsonb_build_array(
      jsonb_build_object('kind', 'distinct_verified_direct_referrals', 'count', v_count, 'required', v_required)
    );
  else
    -- R16: Coordinator MUST hold existing active Volunteer prerequisite, and count ONLY
    -- distinct active Volunteers bound by an authoritative active reporting relationship
    -- (excluding applicant self-assignment).
    select exists (
      select 1 from public.voiceup_role_assignments own_v
      where own_v.workspace_id = p_workspace_id
        and own_v.campaign_id = p_campaign_id
        and own_v.account_id = v_account_id
        and own_v.role_id = 'volunteer'
        and own_v.status = 'active'
    ) into v_has_active_volunteer;

    select count(distinct r.volunteer_account_id)::integer
    into v_count
    from public.voiceup_role_reporting_relationships r
    join public.voiceup_role_assignments va
      on va.assignment_id = r.volunteer_assignment_id
    where r.workspace_id = p_workspace_id
      and r.campaign_id = p_campaign_id
      and r.manager_account_id = v_account_id
      and r.status = 'active'
      and va.status = 'active'
      and va.role_id = 'volunteer'
      and va.account_id <> v_account_id
      and public.voiceup_organise_path_contains(v_effective_jur_path, va.jurisdiction_path);

    v_evidence := jsonb_build_array(
      jsonb_build_object(
        'kind', 'authoritative_subordinate_volunteers',
        'hasActiveVolunteerPrerequisite', v_has_active_volunteer,
        'count', v_count,
        'required', v_required
      )
    );
  end if;

  v_eligible :=
    coalesce(v_profile_complete, false)
    and coalesce(v_has_verified_mobile, false)
    and coalesce(v_has_campaign_consent, false)
    and (p_role_id <> 'coordinator' or coalesce(v_has_active_volunteer, false))
    and (v_inv_valid or v_count >= v_required);

  insert into public.voiceup_role_eligibility_snapshots (
    tenant_id, workspace_id, campaign_id, jurisdiction_id, jurisdiction_path,
    account_id, role_id, policy_id, policy_version, profile_complete,
    qualification_count, qualification_required, invitation_id, evidence,
    eligible, evaluated_at, valid_until, evaluator
  ) values (
    p_workspace_id, p_workspace_id, p_campaign_id, v_effective_jur_id, v_effective_jur_path,
    v_account_id, p_role_id, v_policy.policy_id, v_policy.version,
    (coalesce(v_profile_complete, false) and coalesce(v_has_verified_mobile, false) and coalesce(v_has_campaign_consent, false)),
    v_count, v_required, p_invitation_id, v_evidence,
    v_eligible, v_now, v_valid_until, v_evaluator
  )
  returning eligibility_snapshot_id into v_snapshot_id;

  return jsonb_build_object(
    'eligibilitySnapshotId', v_snapshot_id,
    'eligible', v_eligible,
    'profileComplete', coalesce(v_profile_complete, false),
    'verifiedMobile', coalesce(v_has_verified_mobile, false),
    'campaignConsent', coalesce(v_has_campaign_consent, false),
    'activeVolunteerPrerequisite', case when p_role_id = 'coordinator' then coalesce(v_has_active_volunteer, false) else true end,
    'qualificationCount', v_count,
    'qualificationRequired', v_required,
    'validUntil', v_valid_until,
    'evaluator', v_evaluator,
    'evidence', v_evidence
  );
end;
$$;

-- Convenience reviewer/applicant revalidation entrypoint preserving Policy 17 bypass on bound application
create or replace function public.voiceup_revalidate_role_application_eligibility(
  p_application_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_app public.voiceup_role_applications%rowtype;
begin
  select * into v_app from public.voiceup_role_applications where application_id = p_application_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_application_not_found';
  end if;
  return public.voiceup_compute_role_eligibility_snapshot(
    v_app.workspace_id,
    v_app.campaign_id,
    v_app.role_id,
    v_app.jurisdiction_id,
    v_app.jurisdiction_path,
    v_app.invitation_id,
    v_app.application_id,
    v_app.applicant_account_id
  );
end;
$$;

revoke all on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid, uuid, uuid),
  public.voiceup_revalidate_role_application_eligibility(uuid)
  from public, anon;
grant execute on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid, uuid, uuid),
  public.voiceup_revalidate_role_application_eligibility(uuid)
  to authenticated;

-- ============================================================================
-- R04: Real Server Enforcement Across AI, Geography, Communication, Subscriptions, Security
-- ============================================================================
create or replace function public.voiceup_governance_effective_value(
  p_application text,
  p_key text
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when pl.value is null then null
    when ap.value is not null and public.voiceup_governance_value_within(k.kind, pl.value, ap.value) then ap.value
    else pl.value
  end
  from public.voiceup_governance_config_keys k
  left join public.voiceup_governance_configuration pl on pl.level = 'platform' and pl.application_id = '*' and pl.config_key = k.config_key
  left join public.voiceup_governance_configuration ap on ap.level = 'application' and ap.application_id = p_application and ap.config_key = k.config_key
  where k.config_key = p_key and p_application = any(k.applications);
$$;

create or replace function public.voiceup_cp2_admit_feature_internal(
  p_workspace_id text,
  p_campaign_id text,
  p_feature text,
  p_provider text,
  p_idempotency_key text,
  p_units bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_readiness public.voiceup_governance_provider_readiness%rowtype;
  v_config_key text;
  v_effective_val jsonb;
  v_ai_providers jsonb;
  v_ai_limit jsonb;
begin
  if not public.voiceup_governance_application_permits('campaignos', p_feature) then
    raise exception using errcode = '42501', message = 'governance_capability_not_allocated';
  end if;

  select * into v_readiness
  from public.voiceup_governance_provider_readiness
  where application_id = 'campaignos'
    and feature_key = p_feature
    and provider_key = p_provider
  for share;

  if found and (not v_readiness.declared or not v_readiness.operational) then
    raise exception using errcode = '42501', message = 'governance_provider_disabled';
  end if;

  v_config_key := case p_feature
    when 'sms' then 'communication.sms'
    when 'communication_hub' then 'communication.email'
    when 'whatsapp' then 'communication.whatsapp'
    when 'ai' then 'ai.enabled'
    else null
  end;

  if v_config_key is not null then
    v_effective_val := public.voiceup_governance_effective_value('campaignos', v_config_key);
    if v_effective_val is distinct from 'true'::jsonb and v_effective_val is not null then
      raise exception using errcode = '42501', message = 'governance_configuration_disabled';
    end if;
  end if;

  if p_feature = 'ai' then
    v_ai_providers := public.voiceup_governance_effective_value('campaignos', 'ai.provider');
    if v_ai_providers is not null and not (v_ai_providers ? p_provider) then
      raise exception using errcode = '42501', message = 'governance_ai_provider_not_permitted';
    end if;
    v_ai_limit := public.voiceup_governance_effective_value('campaignos', 'ai.daily_limit');
    if v_ai_limit is not null and p_units > (v_ai_limit #>> '{}')::bigint then
      raise exception using errcode = '42501', message = 'governance_ai_daily_limit_exceeded';
    end if;
  end if;

  return public.voiceup_cp2_admit_feature_internal_v1(
    p_workspace_id,
    p_campaign_id,
    p_feature,
    p_provider,
    p_idempotency_key,
    p_units
  );
end;
$$;

create or replace function public.voiceup_governance_runtime_policy(p_application text default 'campaignos')
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_settings jsonb;
begin
  select coalesce(
    jsonb_object_agg(
      k.config_key,
      public.voiceup_governance_effective_value(p_application, k.config_key)
    ),
    '{}'::jsonb
  )
  into v_settings
  from public.voiceup_governance_config_keys k
  where p_application = any (k.applications);

  return jsonb_build_object(
    'applicationId', p_application,
    'effective', coalesce(v_settings, '{}'::jsonb),
    'enforcement', jsonb_build_object(
      'communication.email', 'enforced_server_admission',
      'communication.sms', 'enforced_server_admission',
      'communication.whatsapp', 'enforced_server_admission',
      'ai.enabled', 'enforced_server_admission',
      'ai.provider', 'enforced_server_admission',
      'ai.daily_limit', 'enforced_server_admission',
      'branding.enabled', 'advisory_configured_consumer_unwired',
      'branding.languages', 'advisory_configured_consumer_unwired',
      'geography.mode', 'enforced_location_validation',
      'geography.allowed_countries', 'enforced_location_validation',
      'subscriptions.enabled', 'advisory_configured_consumer_unwired',
      'subscriptions.max_seats', 'advisory_configured_consumer_unwired',
      'analytics.enabled', 'advisory_configured_consumer_unwired',
      'analytics.retention_days', 'advisory_configured_consumer_unwired',
      'security.mfa_required', 'enforced_edge_jwt_aal_gate',
      'security.session_timeout_minutes', 'enforced_edge_session_age_gate'
    )
  );
end;
$$;

create or replace function public.voiceup_assert_governance_geography(p_trusted_location jsonb)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_mode_cfg jsonb;
  v_countries_cfg jsonb;
  v_country_node jsonb;
  v_country_code text;
  v_country_label text;
  v_allowed boolean;
begin
  if p_trusted_location is null or p_trusted_location = 'null'::jsonb then
    return;
  end if;

  v_mode_cfg := public.voiceup_governance_effective_value('campaignos', 'geography.mode');
  v_countries_cfg := public.voiceup_governance_effective_value('campaignos', 'geography.allowed_countries');
  if v_mode_cfg is null and v_countries_cfg is null then
    return;
  end if;

  select coalesce(
    (
      select elem
      from jsonb_array_elements(coalesce(p_trusted_location -> 'lineageSnapshot', '[]'::jsonb)) elem
      where elem ->> 'level' = 'country'
      limit 1
    ),
    case when p_trusted_location ->> 'level' = 'country' then p_trusted_location else null end
  )
  into v_country_node;

  v_country_code := upper(nullif(btrim(coalesce(v_country_node ->> 'officialCode', '')), ''));
  v_country_label := lower(nullif(btrim(coalesce(v_country_node ->> 'labelSnapshot', '')), ''));

  if v_mode_cfg is not null and not (v_mode_cfg ? 'global') then
    if (v_mode_cfg ? 'india_detailed' or v_mode_cfg ? 'india')
       and coalesce(v_country_code, '') <> 'IN'
       and coalesce(v_country_label, '') <> 'india' then
      raise exception using errcode = '42501', message = 'governance_geography_mode_restricted';
    end if;
  end if;

  if v_countries_cfg is not null then
    select exists (
      select 1
      from jsonb_array_elements_text(v_countries_cfg) allowed_country
      where upper(btrim(allowed_country)) = coalesce(v_country_code, '')
         or lower(btrim(allowed_country)) = coalesce(v_country_label, '')
    ) into v_allowed;
    if not v_allowed then
      raise exception using errcode = '42501', message = 'governance_geography_country_not_allowed';
    end if;
  end if;
end;
$$;

create or replace function public.voiceup_validate_persisted_location_reference_v1(candidate jsonb)
returns jsonb
language plpgsql
stable
strict
security invoker
set search_path = pg_catalog
as $function$
declare
  trusted_dataset_id uuid;
  trusted_node_id text;
  trusted_official_code text;
  trusted_label text;
  trusted_level text;
  trusted_entity_kind text;
  trusted_parents jsonb;
  claimed_parents jsonb;
  trusted_lineage jsonb;
  v_result jsonb;
begin
  if public.voiceup_is_persisted_location_reference_v1_shape(candidate) is distinct from true
     or candidate ->> 'verificationState' <> 'canonical_verified' then
    raise exception using errcode = '22023', message = 'INVALID_PERSISTED_LOCATION_REFERENCE';
  end if;

  select d.id
    into trusted_dataset_id
    from location.datasets d
    where d.authority = candidate ->> 'authority'
      and d.source_dataset = candidate ->> 'sourceDataset'
      and d.dataset_version = candidate ->> 'datasetVersion'
      and d.status = 'active'
      and exists (
        select 1
          from location.dataset_releases r
          where r.dataset_id = d.id
            and r.authority = d.authority
            and r.source_dataset = d.source_dataset
            and r.is_active
      )
    limit 1;

  if trusted_dataset_id is null then
    raise exception using errcode = '22023', message = 'ACTIVE_DATASET_MISMATCH';
  end if;

  select n.node_id, n.official_code, n.display_name, n.level, n.entity_kind
    into trusted_node_id, trusted_official_code, trusted_label, trusted_level, trusted_entity_kind
    from location.nodes n
    where n.dataset_id = trusted_dataset_id
      and n.node_id = candidate ->> 'canonicalNodeId'
      and n.active;

  if trusted_node_id is null then
    raise exception using errcode = '22023', message = 'CANONICAL_NODE_NOT_FOUND';
  end if;
  if trusted_official_code is distinct from candidate ->> 'officialCode' then
    raise exception using errcode = '22023', message = 'OFFICIAL_CODE_MISMATCH';
  end if;
  if trusted_label is distinct from candidate ->> 'labelSnapshot' then
    raise exception using errcode = '22023', message = 'LABEL_MISMATCH';
  end if;
  if trusted_level is distinct from candidate ->> 'level' then
    raise exception using errcode = '22023', message = 'LEVEL_MISMATCH';
  end if;
  if trusted_entity_kind is distinct from candidate ->> 'entityKind' then
    raise exception using errcode = '22023', message = 'ENTITY_KIND_MISMATCH';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'canonicalNodeId', parent_node_id,
        'officialCode', official_code,
        'labelSnapshot', display_name,
        'level', level,
        'entityKind', entity_kind
      ) order by parent_node_id
    ),
    '[]'::jsonb
  )
    into trusted_parents
    from (
      select distinct p.node_id as parent_node_id, p.official_code, p.display_name, p.level, p.entity_kind
        from location.relationships rel
        join location.nodes p
          on p.dataset_id = rel.dataset_id
         and p.node_id = rel.parent_node_id
         and p.active
        where rel.dataset_id = trusted_dataset_id
          and rel.child_node_id = trusted_node_id
    ) immediate_parents;

  select coalesce(jsonb_agg(parent_claim order by parent_claim ->> 'canonicalNodeId'), '[]'::jsonb)
    into claimed_parents
    from jsonb_array_elements(candidate -> 'parents') parent_claim;

  if claimed_parents is distinct from trusted_parents then
    raise exception using errcode = '22023', message = 'PARENTS_MISMATCH';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'canonicalNodeId', ancestor_node_id,
        'officialCode', official_code,
        'labelSnapshot', display_name,
        'level', level,
        'entityKind', entity_kind
      ) order by depth desc, ancestor_node_id
    ),
    '[]'::jsonb
  )
    into trusted_lineage
    from (
      select l.ancestor_node_id, l.depth, a.official_code, a.display_name, a.level, a.entity_kind
        from location.lineage l
        join location.nodes a
          on a.dataset_id = l.dataset_id
         and a.node_id = l.ancestor_node_id
         and a.active
        where l.dataset_id = trusted_dataset_id
          and l.descendant_node_id = trusted_node_id
    ) ordered_ancestors;

  if candidate -> 'lineageSnapshot' is distinct from trusted_lineage then
    raise exception using errcode = '22023', message = 'LINEAGE_MISMATCH';
  end if;

  v_result := jsonb_build_object(
    'schemaVersion', 'voiceup.location-reference/v1',
    'verificationState', 'canonical_verified',
    'canonicalNodeId', trusted_node_id,
    'officialCode', trusted_official_code,
    'labelSnapshot', trusted_label,
    'level', trusted_level,
    'entityKind', trusted_entity_kind,
    'authority', candidate ->> 'authority',
    'sourceDataset', candidate ->> 'sourceDataset',
    'datasetVersion', candidate ->> 'datasetVersion',
    'parents', trusted_parents,
    'lineageSnapshot', trusted_lineage,
    'validation', jsonb_build_object(
      'validatedAt', to_char(statement_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'validatorVersion', 'location-db-v1'
    )
  );

  perform public.voiceup_assert_governance_geography(v_result);
  return v_result;
end;
$function$;

create or replace function public.voiceup_prepare_location_reference_v1(
  candidate jsonb,
  allow_observation boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $function$
declare
  v_trusted jsonb;
begin
  if candidate is null or candidate = 'null'::jsonb then return null; end if;
  if public.voiceup_is_persisted_location_reference_v1_shape(candidate) is distinct from true then
    raise exception using errcode = '22023', message = 'INVALID_PERSISTED_LOCATION_REFERENCE';
  end if;
  if candidate ->> 'verificationState' = 'canonical_verified' then
    v_trusted := public.voiceup_validate_persisted_location_reference_v1(candidate);
    perform public.voiceup_assert_governance_geography(v_trusted);
    return v_trusted;
  end if;
  if candidate ->> 'verificationState' = 'unverified_observation' and not allow_observation then
    raise exception using errcode = '22023', message = 'UNSUPPORTED_LOCATION_OBSERVATION';
  end if;
  if candidate -> 'canonicalNodeId' <> 'null'::jsonb
    or candidate -> 'officialCode' <> 'null'::jsonb
    or candidate ?| array['authority', 'sourceDataset', 'datasetVersion']
  then
    raise exception using errcode = '22023', message = 'UNVERIFIED_CANONICAL_IDENTITY_FORBIDDEN';
  end if;
  return candidate;
end;
$function$;

revoke all on function
  public.voiceup_governance_effective_value(text, text),
  public.voiceup_assert_governance_geography(jsonb)
  from public, anon, authenticated;
grant execute on function
  public.voiceup_governance_effective_value(text, text),
  public.voiceup_assert_governance_geography(jsonb)
  to service_role;

-- ============================================================================
-- R07: Real Persisted Business Effects & Reversals for Act Commands
-- ============================================================================
create table if not exists public.voiceup_campaign_announcements (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  command_execution_id uuid references public.voiceup_act_command_executions(execution_id) on delete set null,
  title text not null,
  body text not null,
  status text not null default 'published' check (status in ('published', 'retracted')),
  published_by uuid not null references auth.users(id) on delete restrict,
  published_at timestamptz not null default now(),
  retracted_at timestamptz,
  retracted_by uuid references auth.users(id) on delete restrict
);

alter table public.voiceup_campaign_announcements enable row level security;
alter table public.voiceup_campaign_announcements force row level security;
revoke all on table public.voiceup_campaign_announcements from public, anon, authenticated;
grant select on table public.voiceup_campaign_announcements to authenticated;

create policy "Announcements readable by campaign operators"
  on public.voiceup_campaign_announcements
  for select to authenticated
  using (public.voiceup_can_approve_field_collection(workspace_id, campaign_id));

create or replace function public.voiceup_execute_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_command_id text,
  p_dedupe_key text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.voiceup_act_command_executions%rowtype;
  v_ws public.voiceup_workspaces%rowtype;
  v_campaigns jsonb;
  v_target_idx integer;
  v_campaign jsonb;
  v_updated_campaign jsonb;
  v_new_campaigns jsonb;
  v_id uuid;
  v_now timestamptz := now();
  v_announcement_id uuid;
  v_cert_settings public.voiceup_campaign_certificate_settings%rowtype;
  v_cert_count bigint := 0;
  v_mission_id text := nullif(btrim(coalesce(p_payload ->> 'missionId', '')), '');
  v_challenge_id text := nullif(btrim(coalesce(p_payload ->> 'challengeId', '')), '');
  v_effect jsonb := '{}'::jsonb;
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_command_forbidden';
  end if;

  if p_command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard', 'issue_certificates') then
    raise exception using errcode = '22023', message = 'act_command_unsupported';
  end if;

  select * into v_existing
  from public.voiceup_act_command_executions
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and command_id = p_command_id
    and dedupe_key = p_dedupe_key
  for update;

  if found and v_existing.status = 'executed' then
    return jsonb_build_object(
      'executionId', v_existing.execution_id,
      'idempotent', true,
      'status', 'executed',
      'executedAt', v_existing.executed_at,
      'businessEffectPersisted', true,
      'resultSummary', v_existing.result_summary
    );
  end if;

  select * into v_ws from public.voiceup_workspaces where id = p_workspace_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'act_workspace_not_found';
  end if;

  v_campaigns := coalesce(v_ws.data -> 'campaigns', '[]'::jsonb);
  select ordinality::integer - 1, elem
  into v_target_idx, v_campaign
  from jsonb_array_elements(v_campaigns) with ordinality as t(elem, ordinality)
  where elem ->> 'id' = p_campaign_id
  limit 1;

  if v_campaign is null then
    raise exception using errcode = 'P0002', message = 'act_campaign_not_found';
  end if;

  -- Perform real transactional business effect per command (R07)
  if p_command_id = 'create_announcement' then
    insert into public.voiceup_campaign_announcements (
      workspace_id, campaign_id, title, body, status, published_by, published_at
    ) values (
      p_workspace_id,
      p_campaign_id,
      coalesce(nullif(btrim(p_payload ->> 'title'), ''), 'Campaign Announcement'),
      coalesce(nullif(btrim(p_payload ->> 'body'), ''), 'Campaign operational update published.'),
      'published',
      v_actor,
      v_now
    ) returning id into v_announcement_id;
    v_effect := jsonb_build_object('announcementId', v_announcement_id, 'status', 'published');

  elsif p_command_id = 'publish_leaderboard' then
    v_updated_campaign := jsonb_set(
      v_campaign,
      '{growthConfiguration,leaderboard,publishedAt}',
      to_jsonb(v_now::text),
      true
    );
    v_new_campaigns := jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false);
    update public.voiceup_workspaces
    set data = jsonb_set(v_ws.data, '{campaigns}', v_new_campaigns, false),
        updated_at = v_now
    where id = p_workspace_id;
    v_effect := jsonb_build_object('leaderboardPublishedAt', v_now, 'previousPublishedAt', v_campaign #>> '{growthConfiguration,leaderboard,publishedAt}');

  elsif p_command_id = 'launch_mission' then
    if v_mission_id is null then
      raise exception using errcode = '22023', message = 'act_mission_id_required';
    end if;
    v_updated_campaign := jsonb_set(
      v_campaign,
      array['growthConfiguration', 'activeMissionStates', v_mission_id],
      jsonb_build_object('status', 'running', 'launchedAt', v_now, 'launchedBy', v_actor::text),
      true
    );
    v_new_campaigns := jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false);
    update public.voiceup_workspaces
    set data = jsonb_set(v_ws.data, '{campaigns}', v_new_campaigns, false),
        updated_at = v_now
    where id = p_workspace_id;
    v_effect := jsonb_build_object('missionId', v_mission_id, 'status', 'running');

  elsif p_command_id = 'launch_challenge' then
    if v_challenge_id is null then
      raise exception using errcode = '22023', message = 'act_challenge_id_required';
    end if;
    v_updated_campaign := jsonb_set(
      v_campaign,
      array['growthConfiguration', 'activeChallengeStates', v_challenge_id],
      jsonb_build_object('status', 'running', 'launchedAt', v_now, 'launchedBy', v_actor::text),
      true
    );
    v_new_campaigns := jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false);
    update public.voiceup_workspaces
    set data = jsonb_set(v_ws.data, '{campaigns}', v_new_campaigns, false),
        updated_at = v_now
    where id = p_workspace_id;
    v_effect := jsonb_build_object('challengeId', v_challenge_id, 'status', 'running');

  elsif p_command_id = 'issue_certificates' then
    select * into v_cert_settings
    from public.voiceup_campaign_certificate_settings
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;

    if not found or not v_cert_settings.certificates_enabled or v_cert_settings.artwork_url is null then
      raise exception using errcode = '55000', message = 'voiceup:certificate_not_available';
    end if;

    -- Issue canonical certificate rows for verified linked supporters not yet issued
    insert into public.voiceup_participation_certificates (
      certificate_id, workspace_id, campaign_id, campaign_slug, campaign_name,
      supporter_account_id, supporter_id, supporter_display_name, participation_date,
      language, configuration_version, verification_reference, status, issued_at
    )
    select
      'VUC-' || upper(substr(encode(digest(p_workspace_id || ':' || p_campaign_id || ':' || sa.supporter_id || ':' || v_now::text, 'sha256'), 'hex'), 1, 20)),
      p_workspace_id,
      p_campaign_id,
      v_cert_settings.campaign_slug,
      coalesce(nullif(v_campaign ->> 'title', ''), v_cert_settings.campaign_slug),
      sa.id,
      sa.supporter_id,
      coalesce(nullif(btrim(signer ->> 'name'), ''), 'Supporter'),
      current_date,
      coalesce(nullif(signer ->> 'languagePreference', ''), 'en'),
      v_cert_settings.configuration_version,
      encode(digest(gen_random_uuid()::text || ':' || sa.supporter_id, 'sha256'), 'hex'),
      'valid',
      v_now
    from public.voiceup_supporter_accounts sa
    join jsonb_array_elements(coalesce(v_ws.data -> 'signers', '[]'::jsonb)) signer
      on signer ->> 'id' = sa.supporter_id and signer ->> 'campaignId' = p_campaign_id
    where sa.workspace_id = p_workspace_id
      and sa.campaign_id = p_campaign_id
      and signer ->> 'status' = 'verified'
      and not exists (
        select 1 from public.voiceup_participation_certificates existing_cert
        where existing_cert.workspace_id = p_workspace_id
          and existing_cert.campaign_id = p_campaign_id
          and existing_cert.supporter_id = sa.supporter_id
      );

    get diagnostics v_cert_count = row_count;
    if v_cert_count = 0 then
      raise exception using errcode = '22023', message = 'act_no_eligible_unissued_supporters';
    end if;
    v_effect := jsonb_build_object('certificatesIssued', v_cert_count);
  end if;

  insert into public.voiceup_act_command_executions (
    workspace_id, campaign_id, command_id, dedupe_key, actor_user_id, status, payload, result_summary, executed_at
  ) values (
    p_workspace_id, p_campaign_id, p_command_id, p_dedupe_key, v_actor, 'executed',
    coalesce(p_payload, '{}'::jsonb),
    jsonb_build_object('persistedAt', v_now, 'commandId', p_command_id, 'campaignId', p_campaign_id) || v_effect,
    v_now
  )
  on conflict (workspace_id, campaign_id, command_id, dedupe_key) do update
    set status = 'executed',
        actor_user_id = v_actor,
        payload = excluded.payload,
        result_summary = excluded.result_summary,
        executed_at = v_now,
        undone_at = null,
        undone_by = null
  returning execution_id into v_id;

  if v_announcement_id is not null then
    update public.voiceup_campaign_announcements
    set command_execution_id = v_id
    where id = v_announcement_id;
  end if;

  return jsonb_build_object(
    'executionId', v_id,
    'idempotent', false,
    'status', 'executed',
    'executedAt', v_now,
    'businessEffectPersisted', true,
    'resultSummary', v_effect
  );
end;
$$;

create or replace function public.voiceup_undo_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_execution_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.voiceup_act_command_executions%rowtype;
  v_ws public.voiceup_workspaces%rowtype;
  v_campaigns jsonb;
  v_target_idx integer;
  v_campaign jsonb;
  v_updated_campaign jsonb;
  v_now timestamptz := now();
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_undo_forbidden';
  end if;

  select * into v_row
  from public.voiceup_act_command_executions
  where execution_id = p_execution_id
    and workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'act_command_execution_not_found';
  end if;

  if v_row.command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard') then
    raise exception using errcode = '22023', message = 'act_undo_unsupported';
  end if;

  if v_row.status = 'undone' then
    return jsonb_build_object('executionId', v_row.execution_id, 'status', 'undone', 'idempotent', true, 'undoneAt', v_row.undone_at);
  end if;

  -- Reverse actual persisted business state (R07)
  if v_row.command_id = 'create_announcement' then
    update public.voiceup_campaign_announcements
    set status = 'retracted', retracted_at = v_now, retracted_by = v_actor
    where command_execution_id = v_row.execution_id and status = 'published';
  else
    select * into v_ws from public.voiceup_workspaces where id = p_workspace_id for update;
    if found then
      v_campaigns := coalesce(v_ws.data -> 'campaigns', '[]'::jsonb);
      select ordinality::integer - 1, elem
      into v_target_idx, v_campaign
      from jsonb_array_elements(v_campaigns) with ordinality as t(elem, ordinality)
      where elem ->> 'id' = p_campaign_id
      limit 1;

      if v_campaign is not null then
        if v_row.command_id = 'publish_leaderboard' then
          v_updated_campaign := v_campaign #- '{growthConfiguration,leaderboard,publishedAt}';
        elsif v_row.command_id = 'launch_mission' then
          v_updated_campaign := jsonb_set(
            v_campaign,
            array['growthConfiguration', 'activeMissionStates', v_row.result_summary ->> 'missionId', 'status'],
            '"cancelled"'::jsonb,
            true
          );
        elsif v_row.command_id = 'launch_challenge' then
          v_updated_campaign := jsonb_set(
            v_campaign,
            array['growthConfiguration', 'activeChallengeStates', v_row.result_summary ->> 'challengeId', 'status'],
            '"cancelled"'::jsonb,
            true
          );
        end if;
        update public.voiceup_workspaces
        set data = jsonb_set(v_ws.data, '{campaigns}', jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false), false),
            updated_at = v_now
        where id = p_workspace_id;
      end if;
    end if;
  end if;

  update public.voiceup_act_command_executions
  set status = 'undone',
      undone_at = v_now,
      undone_by = v_actor
  where execution_id = p_execution_id;

  return jsonb_build_object('executionId', p_execution_id, 'status', 'undone', 'idempotent', false, 'undoneAt', v_now, 'businessEffectReversed', true);
end;
$$;

revoke all on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  to authenticated;

-- ============================================================================
-- R12 (AT-R12-02): Persistent Post-Confirmation Auth Metadata Cleanup &
-- Preservation Across Subsequent Unrelated auth.users Updates
-- ============================================================================
create or replace function public.voiceup_clear_admin_unverified_on_confirm()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if old.email_confirmed_at is null
     and new.email_confirmed_at is not null
     and not coalesce(new.email, '') ~* '\.invalid$'
     and not coalesce(new.email, '') ~* '@([a-z0-9-]+\.)*voiceup\.internal$'
     and not public.voiceup_is_internal_auth_email(new.email)
     and not coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
     and not coalesce(new.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
     and coalesce(new.raw_app_meta_data ? 'voiceup_admin_provisioned_unverified', false) then
    new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb) - 'voiceup_admin_provisioned_unverified';
  end if;
  return new;
end;
$$;

drop trigger if exists voiceup_clear_admin_unverified_on_confirm_trigger on auth.users;
create trigger voiceup_clear_admin_unverified_on_confirm_trigger
before update of email_confirmed_at, email on auth.users
for each row execute function public.voiceup_clear_admin_unverified_on_confirm();

create or replace function public.voiceup_sync_auth_user_account()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account_id uuid;
  v_email text;
  v_phone text;
  v_internal boolean;
  v_admin_unverified boolean;
  v_already_verified_email boolean := false;
  v_effective_email_verified_at timestamptz;
begin
  v_internal := public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);

  if v_internal then
    v_account_id := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    insert into public.voiceup_accounts(account_id, auth_user_id, updated_at)
    values (v_account_id, new.id, clock_timestamp())
    on conflict (auth_user_id) do update set updated_at = excluded.updated_at;
    if exists (
      select 1 from public.voiceup_account_identifiers
      where account_id = v_account_id and identifier_kind in ('email', 'phone')
    ) then
      raise exception using errcode = '23514', message = 'voiceup:internal_contact_registry_denied';
    end if;
    return new;
  end if;

  insert into public.voiceup_accounts(auth_user_id, updated_at)
  values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at
  returning account_id into v_account_id;

  if v_account_id is null then
    select account_id into v_account_id from public.voiceup_accounts where auth_user_id = new.id;
  end if;

  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);

  v_admin_unverified := coalesce(new.raw_app_meta_data @> '{"voiceup_admin_provisioned_unverified":true}'::jsonb, false);
  if tg_op = 'UPDATE'
     and old.email_confirmed_at is null
     and new.email_confirmed_at is not null
     and not coalesce(new.email, '') ~* '\.invalid$' then
    v_admin_unverified := false;
  end if;

  if v_email is not null and (
    v_email ~ '\.invalid$'
    or v_email ~ '@([a-z0-9-]+\.)*voiceup\.internal$'
    or public.voiceup_is_internal_auth_email(v_email)
  ) then
    v_email := null;
  end if;

  update public.voiceup_account_identifiers
  set active = false, verified_at = null, updated_at = clock_timestamp()
  where account_id = v_account_id
    and active
    and (
      (identifier_kind = 'email' and normalized_value is distinct from v_email)
      or (identifier_kind = 'phone' and normalized_value is distinct from v_phone)
    );

  if v_email is not null then
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'email' and normalized_value = v_email and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    -- Preserve verified status across subsequent unrelated auth.users updates once real confirmation happened
    if tg_op = 'UPDATE'
       and old.email_confirmed_at is not null
       and new.email_confirmed_at is not null
       and old.email is not distinct from new.email then
      select exists (
        select 1 from public.voiceup_account_identifiers
        where account_id = v_account_id
          and identifier_kind = 'email'
          and normalized_value = v_email
          and verified_at is not null
      ) into v_already_verified_email;
    end if;

    v_effective_email_verified_at := case
      when v_admin_unverified and not v_already_verified_email then null
      else new.email_confirmed_at
    end;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'email', v_email, v_effective_email_verified_at, true, clock_timestamp()
    )
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;

    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  if v_phone is not null then
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'phone' and normalized_value = v_phone and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'phone', v_phone, new.phone_confirmed_at, true, clock_timestamp()
    )
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;

    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  return new;
end;
$$;

commit;
