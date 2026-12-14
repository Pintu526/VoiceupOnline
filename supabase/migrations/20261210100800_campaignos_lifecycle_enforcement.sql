begin;
-- A derived lifecycle does not silently rewrite Published, extend dates,
-- reactivate suspended subscriptions or alter historical supporter records.
create function public.voiceup_cp2_campaign_availability(p_campaign jsonb,p_organization jsonb,p_today date)
returns text language sql immutable set search_path=pg_catalog as $$
 select case
  when nullif(p_campaign->>'archivedAt','') is not null or p_campaign->>'status'='Closed' then 'completed'
  when nullif(p_organization->>'subscriptionStatus','') is not null and p_organization->>'subscriptionStatus' not in ('Active','Trial') then 'suspended'
  when p_organization->>'subscriptionStatus'='Trial' and nullif(p_organization->>'trialEndsAt','') is not null and
   (left(p_organization->>'trialEndsAt',10) !~ '^\d{4}-\d{2}-\d{2}$'
    or not pg_input_is_valid(p_organization->>'trialEndsAt','timestamptz')
    or left(p_organization->>'trialEndsAt',10)<to_char(p_today,'YYYY-MM-DD')) then 'suspended'
  when p_campaign->>'status'='Draft' then 'draft'
  when nullif(p_campaign->>'endDate','') is not null and
   ((p_campaign->>'endDate') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(p_campaign->>'endDate','date') or p_campaign->>'endDate'<to_char(p_today,'YYYY-MM-DD')) then 'expired'
  when p_campaign->>'status'='Paused' then 'paused'
  when nullif(p_campaign->>'startDate','') is not null and
   ((p_campaign->>'startDate') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(p_campaign->>'startDate','date') or p_campaign->>'startDate'>to_char(p_today,'YYYY-MM-DD')) then 'scheduled'
  when p_campaign->>'status'='Published' then 'active' else 'draft' end;
$$;
alter function public.voiceup_cp2_lifecycle_state(text,text) rename to voiceup_cp2_lifecycle_state_v1;
create function public.voiceup_cp2_lifecycle_state(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb; w jsonb; c jsonb;
begin
 result:=public.voiceup_cp2_lifecycle_state_v1(p_workspace_id,p_campaign_id);
 select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
 select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
 return result||jsonb_build_object('availability',public.voiceup_cp2_campaign_availability(c,w->'organization',current_date));
end;
$$;
do $$ declare definition text; marker text; begin
 definition:=pg_get_functiondef('public.voiceup_cp2_transition_lifecycle(text,text,text,text)'::regprocedure);
 marker:='if p_action=''pause'' and state->>''status''=''Published'' then';
 if strpos(definition,marker)=0 then raise exception 'CP2 lifecycle contract changed'; end if;
 definition:=replace(definition,marker,'if p_action=''complete'' and state->>''status'' in (''Published'',''Paused'') then v_target:=''Closed''; elsif p_action=''pause'' and state->>''status''=''Published'' then');
 execute definition;
end; $$;

-- Enforce online acceptance inside the existing canonical workspace write,
-- including direct API callers. Existing verified records, profile edits and
-- historical paper processing are not reclassified or removed.
create function public.voiceup_cp2_guard_online_lifecycle()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare signer jsonb; c jsonb;
begin
 if new.data->'signers' is not distinct from old.data->'signers' then return new; end if;
 for signer in select value from jsonb_array_elements(coalesce(new.data->'signers','[]'::jsonb)) s
  where s->>'source'='online' and s->>'status'='verified'
   and not exists(select 1 from jsonb_array_elements(coalesce(old.data->'signers','[]'::jsonb)) prior
    where prior->>'id'=s->>'id' and prior->>'campaignId'=s->>'campaignId' and prior->>'status'='verified') loop
  select value into c from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) where value->>'id'=signer->>'campaignId';
  if c is null or public.voiceup_cp2_campaign_availability(c,new.data->'organization',current_date)<>'active' then
   raise exception using errcode='42501',message='campaign_participation_unavailable'; end if;
 end loop;
 return new;
end;
$$;
create trigger voiceup_cp2_guard_online_lifecycle_trigger before update of data on public.voiceup_workspaces
 for each row execute function public.voiceup_cp2_guard_online_lifecycle();
revoke all on function public.voiceup_cp2_guard_online_lifecycle(),public.voiceup_cp2_lifecycle_state_v1(text,text),
 public.voiceup_cp2_lifecycle_state(text,text) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_lifecycle_state(text,text) to authenticated;
commit;
