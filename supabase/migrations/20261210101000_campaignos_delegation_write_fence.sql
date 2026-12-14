begin;
create function public.voiceup_cp2_assign_existing_member(p_workspace_id text,p_campaign_id text,p_user_id uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare assignment uuid; slug text;
begin
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
  raise exception using errcode='42501',message='cp2_delegation_admin_required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace_id||':'||p_campaign_id,0));
 perform 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id
  and user_id in (auth.uid(),p_user_id) and active order by user_id for share;
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true
  or not exists(select 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_user_id
    and role='campaign_admin' and active) then
  raise exception using errcode='42501',message='cp2_existing_workspace_member_required'; end if;
 select normalized_slug into strict slug from public.voiceup_campaign_identity_registry where workspace_id=p_workspace_id and campaign_id=p_campaign_id;
 select id into assignment from public.workspace_resource_members where workspace_id=p_workspace_id and user_id=p_user_id and
  application_key='voiceup' and role='campaign_admin' and resource_type='campaign' and resource_id=p_campaign_id and active and revoked_at is null;
 if found then return assignment; end if;
 insert into public.workspace_resource_members(workspace_id,user_id,application_key,role,resource_type,resource_id,resource_slug,active,assigned_by)
 values(p_workspace_id,p_user_id,'voiceup','campaign_admin','campaign',p_campaign_id,slug,true,auth.uid()) returning id into assignment;
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,after_state)
  values(p_workspace_id,p_campaign_id,auth.uid(),'delegation.assigned',assignment::text,jsonb_build_object('userId',p_user_id));
 return assignment;
end; $$;

-- Applies to existing and new configuration writers, not only the Studio UI.
-- Public supporter writes do not change campaign configuration and are exempt.
create function public.voiceup_cp2_guard_delegated_configuration()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare c jsonb;
begin
 if new.data->'campaigns' is not distinct from old.data->'campaigns' or auth.uid() is null then return new; end if;
 if exists(select 1 from public.voiceup_workspace_members where workspace_id=old.id and user_id=auth.uid() and active
    and role in ('platform_owner','workspace_admin')) then return new; end if;
 if not exists(select 1 from public.voiceup_workspace_members where workspace_id=old.id and user_id=auth.uid() and active and role='campaign_admin') then return new; end if;
 for c in select value from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) item
  where not exists(select 1 from jsonb_array_elements(coalesce(old.data->'campaigns','[]'::jsonb)) prior where prior=item) loop
  if public.voiceup_cp2_campaign_role(old.id,c->>'id') is distinct from 'campaign_admin' then
   raise exception using errcode='42501',message='cp2_delegated_configuration_forbidden'; end if;
  perform public.voiceup_cp2_validate_extended_scope(old.id,c->>'id',public.voiceup_campaign_studio_configuration(c));
 end loop;
 if exists(select 1 from jsonb_array_elements(coalesce(old.data->'campaigns','[]'::jsonb)) prior
   where not exists(select 1 from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) next where next->>'id'=prior->>'id')) then
  raise exception using errcode='42501',message='cp2_delegated_configuration_forbidden'; end if;
 return new;
end; $$;
create trigger voiceup_cp2_guard_delegated_configuration_trigger before update of data on public.voiceup_workspaces
 for each row execute function public.voiceup_cp2_guard_delegated_configuration();
revoke all on function public.voiceup_cp2_assign_existing_member(text,text,uuid),public.voiceup_cp2_guard_delegated_configuration() from public,anon,authenticated;
grant execute on function public.voiceup_cp2_assign_existing_member(text,text,uuid) to authenticated;
commit;
