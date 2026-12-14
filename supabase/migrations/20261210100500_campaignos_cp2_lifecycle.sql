-- Pause and resume in the canonical workspace transaction without rewriting campaign history.
begin;

create function public.voiceup_cp2_lifecycle_state(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare c jsonb; v_updated timestamptz;
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  select item.value,w.updated_at into strict c,v_updated
    from public.voiceup_workspaces w cross join lateral jsonb_array_elements(w.data->'campaigns') item
    where w.id=p_workspace_id and item.value->>'id'=p_campaign_id;
  return jsonb_build_object('status',c->>'status','archived',nullif(c->>'archivedAt','') is not null,
    'token',public.voiceup_campaign_studio_snapshot_checksum(jsonb_build_array(p_workspace_id,p_campaign_id,v_updated,c->>'status')));
end;
$$;

create function public.voiceup_cp2_transition_lifecycle(p_workspace_id text,p_campaign_id text,p_action text,p_token text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  w public.voiceup_workspaces%rowtype;
  c jsonb;
  state jsonb;
  v_target text;
  v_end text;
  v_limit integer;
  v_campaigns jsonb;
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id,0));
  select * into strict w from public.voiceup_workspaces where id=p_workspace_id for update;
  state:=public.voiceup_cp2_lifecycle_state(p_workspace_id,p_campaign_id);
  if p_token is null or p_token is distinct from state->>'token' then
    raise exception using errcode='40001',message='campaign_studio_lifecycle_stale';
  end if;
  if state->'archived'='true'::jsonb then
    raise exception using errcode='42501',message='campaign_studio_lifecycle_unavailable';
  end if;
  if p_action='pause' and state->>'status'='Published' then
    v_target:='Paused';
  elsif p_action='resume' and state->>'status'='Paused' then
    v_target:='Published';
    select value into strict c from jsonb_array_elements(w.data->'campaigns') where value->>'id'=p_campaign_id;
    v_end:=nullif(c->>'endDate','');
    if v_end is not null and (v_end !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         or not pg_input_is_valid(v_end,'date') or v_end < to_char(current_date,'YYYY-MM-DD')) then
      raise exception using errcode='22023',message='campaign_studio_lifecycle_expired';
    end if;
    if not coalesce(w.data#>>'{organization,subscriptionStatus}'='Active' or (
      w.data#>>'{organization,subscriptionStatus}'='Trial'
      and (w.data#>>'{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and pg_input_is_valid(w.data#>>'{organization,trialEndsAt}','date')
      and (w.data#>>'{organization,trialEndsAt}') >= to_char(current_date,'YYYY-MM-DD')
    ),false) then
      raise exception using errcode='42501',message='campaign_studio_publish_unavailable';
    end if;
    v_limit:=case w.data#>>'{organization,plan}'
      when 'Free Trial' then 1 when 'Starter' then 1 when 'Growth' then 5 when 'Professional' then 5
      when 'Pro Movement' then null when 'Enterprise' then null else 0 end;
    if v_limit is not null and v_limit <= (select count(*) from jsonb_array_elements(w.data->'campaigns') item
      where item->>'id'<>p_campaign_id and item->>'status' in ('Published','Paused')) then
      raise exception using errcode='42501',message='campaign_studio_plan_limit';
    end if;
  else
    raise exception using errcode='22023',message='campaign_studio_lifecycle_unavailable';
  end if;
  select jsonb_agg(case when value->>'id'=p_campaign_id then jsonb_set(value,'{status}',to_jsonb(v_target)) else value end order by ordinality)
    into v_campaigns from jsonb_array_elements(w.data->'campaigns') with ordinality;
  perform public.voiceup_commit_workspace_state_v2(p_workspace_id,w.updated_at,w.data,
    jsonb_set(w.data,'{campaigns}',v_campaigns),'[]'::jsonb,false,auth.uid(),'campaign_studio_lifecycle');
  insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
    values (p_workspace_id,p_campaign_id,auth.uid(),'campaign_'||p_action,p_campaign_id,
      jsonb_build_object('status',state->>'status'),jsonb_build_object('status',v_target));
  return public.voiceup_cp2_lifecycle_state(p_workspace_id,p_campaign_id);
end;
$$;

revoke all on function public.voiceup_cp2_lifecycle_state(text,text),public.voiceup_cp2_transition_lifecycle(text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.voiceup_cp2_lifecycle_state(text,text),public.voiceup_cp2_transition_lifecycle(text,text,text,text)
  to authenticated;

commit;
