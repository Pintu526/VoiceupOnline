begin;
-- Administrative workspace-save calls already carry the server-authenticated
-- actor UUID. Recheck that actor under the canonical writer's workspace lock;
-- a service JWT is not evidence of the actor's delegated authority.
create function public.voiceup_cp2_validate_delegated_actor_write(p_workspace_id text,p_before jsonb,p_after jsonb,p_actor uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare member_role text; member_active boolean; member_count integer; collection text; item jsonb; campaign text;
 assignment public.workspace_resource_members%rowtype; matches integer; old_location jsonb; new_location jsonb;
begin
 if p_actor is null then raise exception using errcode='42501',message='cp2_actor_required'; end if;
 -- Lock existing global authority before checking local membership.
 perform 1 from public.organization_members where user_id=p_actor and role='platform_owner' for share;
 if found then return; end if;
 perform 1 from public.voiceup_workspace_members where user_id=p_actor and role='platform_owner' and active order by workspace_id for share;
 if found then return; end if;
 perform 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor for share;
 select count(*) into member_count from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor;
 if member_count=0 then raise exception using errcode='42501',message='cp2_actor_membership_missing'; end if;
 if member_count<>1 then raise exception using errcode='42501',message='cp2_actor_membership_ambiguous'; end if;
 select role,active into member_role,member_active from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor;
 if member_active is distinct from true then raise exception using errcode='42501',message='cp2_actor_membership_inactive'; end if;
 if member_role='workspace_admin' then return; end if;
 if member_role is distinct from 'campaign_admin' then raise exception using errcode='42501',message='cp2_actor_write_role_forbidden'; end if;
 if (p_before-array['campaigns','signers','scanItems','auditLogs']) is distinct from
    (p_after-array['campaigns','signers','scanItems','auditLogs']) then
  raise exception using errcode='42501',message='cp2_delegated_workspace_scope_forbidden'; end if;
 perform 1 from public.workspace_resource_members where workspace_id=p_workspace_id and user_id=p_actor
   and application_key='voiceup' and resource_type='campaign' and role='campaign_admin' order by id for share;
 foreach collection in array array['campaigns','signers','scanItems','auditLogs'] loop
  -- Inspect both sides: deletion or moving an existing resource cannot escape
  -- the old campaign's authorization by changing its new campaignId.
  for item in
   select prior.item from jsonb_array_elements(coalesce(p_before->collection,'[]'::jsonb)) prior(item)
    where not exists(select 1 from jsonb_array_elements(coalesce(p_after->collection,'[]'::jsonb)) next(item) where next.item=prior.item)
   union
   select next.item from jsonb_array_elements(coalesce(p_after->collection,'[]'::jsonb)) next(item)
    where not exists(select 1 from jsonb_array_elements(coalesce(p_before->collection,'[]'::jsonb)) prior(item) where prior.item=next.item)
  loop
   campaign:=coalesce(item->>'campaignId',item->>'id');
   select count(*) into matches from public.workspace_resource_members a
    join public.voiceup_campaign_identity_registry r on r.campaign_id=a.resource_id and r.workspace_id=a.workspace_id
    where a.workspace_id=p_workspace_id and a.user_id=p_actor and a.application_key='voiceup' and a.resource_type='campaign'
      and a.role='campaign_admin' and a.resource_id=campaign and a.active and a.revoked_at is null
      and (a.cp2_expires_at is null or a.cp2_expires_at>clock_timestamp())
      and (a.resource_slug is null or lower(btrim(a.resource_slug))=r.normalized_slug);
   if matches<>1 then raise exception using errcode='42501',message='cp2_delegated_actor_assignment_required'; end if;
   select * into strict assignment from public.workspace_resource_members a where a.workspace_id=p_workspace_id and a.user_id=p_actor
    and a.application_key='voiceup' and a.resource_type='campaign' and a.role='campaign_admin' and a.resource_id=campaign
    and a.active and a.revoked_at is null and (a.cp2_expires_at is null or a.cp2_expires_at>clock_timestamp());
   if assignment.cp2_jurisdiction is not null then
    select c->'locationReference' into old_location from jsonb_array_elements(p_before->'campaigns') c where c->>'id'=campaign;
    select c->'locationReference' into new_location from jsonb_array_elements(p_after->'campaigns') c where c->>'id'=campaign;
    if not public.voiceup_cp2_jurisdiction_covers(assignment.cp2_jurisdiction,old_location)
      or not public.voiceup_cp2_jurisdiction_covers(assignment.cp2_jurisdiction,new_location) then
     raise exception using errcode='42501',message='cp2_delegated_actor_jurisdiction_forbidden'; end if;
   end if;
  end loop;
 end loop;
end; $$;
revoke all on function public.voiceup_cp2_validate_delegated_actor_write(text,jsonb,jsonb,uuid) from public,anon,authenticated;

-- Preserve the canonical implementation and history source; expose only checked entry points.
do $$ declare definition text; marker text:='if current_state is not null and ('; begin
 definition:=pg_get_functiondef('public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text)'::regprocedure);
 if (length(definition)-length(replace(definition,marker,'')))/length(marker)<>1 then raise exception 'CP2 canonical workspace writer contract changed'; end if;
end; $$;
alter function public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) rename to voiceup_cp2_commit_workspace_core;
revoke all on function public.voiceup_cp2_commit_workspace_core(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) from public,anon,authenticated,service_role;
create function public.voiceup_commit_workspace_state_v2(p_workspace_id text,p_expected_updated_at timestamptz,p_base_state jsonb,p_next_state jsonb,p_public_rows jsonb,p_allow_create boolean default false,p_actor_user_id uuid default null,p_change_source text default 'workspace_save')
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare current_state jsonb;
begin
 if p_change_source='workspace_save' then
  select data into strict current_state from public.voiceup_workspaces where id=p_workspace_id for update;
  perform public.voiceup_cp2_validate_delegated_actor_write(p_workspace_id,current_state,p_next_state,p_actor_user_id);
 end if;
 return public.voiceup_cp2_commit_workspace_core(p_workspace_id,p_expected_updated_at,p_base_state,p_next_state,p_public_rows,p_allow_create,p_actor_user_id,p_change_source);
end; $$;
revoke all on function public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) from public,anon,authenticated;
grant execute on function public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) to service_role;
create function public.voiceup_cp2_commit_authorized_workspace(p_workspace_id text,p_expected_updated_at timestamptz,p_base_state jsonb,p_next_state jsonb,p_public_rows jsonb,p_allow_create boolean,p_actor_user_id uuid,p_change_source text,p_authorization_route text,p_expected_role text,p_customer_session_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare current_state jsonb; actual_role text;
begin
 if p_change_source is distinct from 'workspace_save' or p_allow_create is distinct from false then
  raise exception using errcode='42501',message='cp2_authorized_save_required'; end if;
 select data into strict current_state from public.voiceup_workspaces where id=p_workspace_id for update;
 if p_authorization_route='customer_session' then
  perform 1 from public.voiceup_customer_sessions where id=p_customer_session_id and workspace_id=p_workspace_id
   and role='organization_admin' and revoked_at is null and expires_at>clock_timestamp() and btrim(campaign_id)<>'' for share;
  if not found or p_expected_role is distinct from 'organization_admin' then
   raise exception using errcode='42501',message='cp2_customer_session_invalid'; end if;
 elsif p_authorization_route='platform_admin' then
  perform 1 from public.organization_members where user_id=p_actor_user_id and role='platform_owner' for share;
  if not found then
   perform 1 from public.voiceup_workspace_members where user_id=p_actor_user_id and role='platform_owner' and active order by workspace_id for share;
   if not found then raise exception using errcode='42501',message='cp2_platform_authority_lost'; end if;
  end if;
  if p_expected_role is distinct from 'platform_owner' then raise exception using errcode='42501',message='cp2_role_changed'; end if;
 elsif p_authorization_route='workspace_member' then
  select role into strict actual_role from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor_user_id and active for share;
  if actual_role is distinct from p_expected_role then raise exception using errcode='42501',message='cp2_role_changed'; end if;
  if actual_role is null or actual_role not in ('workspace_admin','campaign_admin') then
    raise exception using errcode='42501',message='cp2_actor_write_role_forbidden'; end if;
   if actual_role='campaign_admin' then
   perform public.voiceup_cp2_validate_delegated_actor_write(p_workspace_id,current_state,p_next_state,p_actor_user_id);
  end if;
 else raise exception using errcode='42501',message='cp2_authorization_route_invalid'; end if;
 return public.voiceup_cp2_commit_workspace_core(p_workspace_id,p_expected_updated_at,p_base_state,p_next_state,p_public_rows,p_allow_create,p_actor_user_id,p_change_source);
end; $$;
revoke all on function public.voiceup_cp2_commit_authorized_workspace(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_commit_authorized_workspace(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text,text,text,uuid) to service_role;
notify pgrst,'reload schema';
-- Existing RPC grants, public signing, account ownership and provider paths are unchanged.
commit;
