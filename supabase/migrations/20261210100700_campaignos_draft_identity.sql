begin;
-- The existing workspace writer remains the only canonical campaign writer.
-- A repeated create with the same permanent campaign ID is never a second create.
create function public.voiceup_cp2_save_campaign_draft(p_workspace_id text,p_campaign jsonb,p_expected_campaign jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w public.voiceup_workspaces%rowtype; c jsonb; next_campaign jsonb; items jsonb; role_count integer;
begin
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' then
  raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 select count(*) into role_count from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=auth.uid()
  and active and role in ('platform_owner','workspace_admin');
 if role_count<>1 then raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 if jsonb_typeof(p_campaign)<>'object' or nullif(btrim(p_campaign->>'id'),'') is null or char_length(p_campaign->>'id')>150
  or nullif(p_campaign->>'slug','') is null or (p_campaign->>'slug') !~ '^[a-z0-9][a-z0-9-]{0,149}$' or nullif(btrim(p_campaign->>'title'),'') is null then
  raise exception using errcode='22023',message='campaign_studio_draft_invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace_id||':'||(p_campaign->>'id'),0));
 select * into strict w from public.voiceup_workspaces where id=p_workspace_id for update;
 -- Keep the authorization row stable until the canonical write commits.
 perform 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=auth.uid()
  and active and role in ('platform_owner','workspace_admin') for share;
 if not exists(select 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=auth.uid()
    and active and role in ('platform_owner','workspace_admin')) then
  raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 next_campaign:=(p_campaign-'adminPasscode') || '{"status":"Draft","adminPasscode":""}'::jsonb;
 select value into c from jsonb_array_elements(coalesce(w.data->'campaigns','[]'::jsonb)) where value->>'id'=next_campaign->>'id';
 if c is not null then
  if c=next_campaign then return c; end if;
  if c->>'status' is distinct from 'Draft' or c->>'slug' is distinct from next_campaign->>'slug'
    or p_expected_campaign is null or c is distinct from p_expected_campaign then
   raise exception using errcode='40001',message='campaign_studio_stale'; end if;
  if exists(select 1 from public.voiceup_campaign_studio_revisions where workspace_id=p_workspace_id and campaign_id=c->>'id' and cp2_base_checksum is not null) then
   raise exception using errcode='42501',message='campaign_studio_use_revision_editor'; end if;
  select jsonb_agg(case when value->>'id'=c->>'id' then next_campaign else value end order by ordinality) into items
   from jsonb_array_elements(w.data->'campaigns') with ordinality;
 else
  if not coalesce(w.data#>>'{organization,subscriptionStatus}'='Active' or (
    w.data#>>'{organization,subscriptionStatus}'='Trial' and (
      nullif(w.data#>>'{organization,trialEndsAt}','') is null or (
        (w.data#>>'{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
        and pg_input_is_valid(w.data#>>'{organization,trialEndsAt}','timestamptz')
        and left(w.data#>>'{organization,trialEndsAt}',10)>=to_char(current_date,'YYYY-MM-DD')))),false) then
   raise exception using errcode='42501',message='campaign_studio_subscription_inactive'; end if;
  -- Match the existing create contract: every saved campaign consumes a slot.
  -- Unknown plans retain the least-privileged Free Trial limit.
  if jsonb_array_length(coalesce(w.data->'campaigns','[]'::jsonb)) >= (case w.data#>>'{organization,plan}'
    when 'Growth' then 5 when 'Professional' then 5 when 'Pro Movement' then 2147483647
    when 'Enterprise' then 2147483647 else 1 end) then
   raise exception using errcode='42501',message='campaign_studio_campaign_limit'; end if;
  if p_expected_campaign is not null or exists(select 1 from public.voiceup_campaign_identity_registry where campaign_id=next_campaign->>'id') then
   raise exception using errcode='40001',message='campaign_studio_stale'; end if;
  items:=coalesce(w.data->'campaigns','[]'::jsonb)||jsonb_build_array(next_campaign);
 end if;
 if not public.voiceup_campaign_studio_validate_configuration(public.voiceup_campaign_studio_configuration(next_campaign)) then
  raise exception using errcode='22023',message='campaign_studio_configuration_invalid'; end if;
 perform public.voiceup_commit_workspace_state_v2(p_workspace_id,w.updated_at,w.data,jsonb_set(w.data,'{campaigns}',items),
  '[]'::jsonb,false,auth.uid(),'campaign_studio_draft');
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
  values(p_workspace_id,next_campaign->>'id',auth.uid(),'campaign.draft_saved',next_campaign->>'id',
    case when c is null then null else jsonb_build_object('status',c->>'status') end,jsonb_build_object('status','Draft'));
 return next_campaign;
end;
$$;
revoke all on function public.voiceup_cp2_save_campaign_draft(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_save_campaign_draft(text,jsonb,jsonb) to authenticated;
commit;
