-- Rollback for 20270102100000_authority_engagement.sql. The earlier history goes on as before: its two functions get their earlier text back.
-- What people recorded is evidence. Columns and events that hold any stay, closed to every browser role, and the migration takes them up again.
begin;
drop function if exists public.voiceup_advance_authority_communication(text,text,text,uuid,integer,uuid,jsonb,text), public.voiceup_save_authority_communication_policy(text,text,integer,jsonb,text),
  public.voiceup_authority_engagement_overview(text,text,text);
drop trigger if exists voiceup_authority_engagement_guard on public.voiceup_authority_communications;
drop function if exists public.voiceup_authority_engagement_guard();
create or replace function public.voiceup_authority_communication_json(p public.voiceup_authority_communications, p_full boolean)
returns jsonb language sql stable set search_path = pg_catalog, public as $$
  select jsonb_build_object('id', p.id, 'campaignId', p.campaign_id, 'authorityId', p.authority_id, 'authority', p.authority, 'copies', p.copies,
    'channel', p.channel, 'contact', p.contact, 'contactState', p.contact_state, 'subject', p.subject, 'locale', p.locale, 'status', p.status,
    'revision', p.revision, 'attempts', p.attempts, 'provider', p.provider, 'providerReference', p.provider_reference, 'failure', p.failure,
    'origin', p.origin, 'deviceRecordedAt', p.device_recorded_at, 'createdAt', p.created_at, 'approvedAt', p.approved_at, 'sentOn', p.sent_on,
    'repliedOn', p.replied_on, 'followUpOn', p.follow_up_on, 'followUpNote', p.follow_up_note, 'updatedAt', p.updated_at, 'attachments', p.attachments)
  || case when p_full then jsonb_build_object('body', p.body, 'templateVersion', p.template_version, 'participantConsent',
       case when p.appeal_id is null then null when exists (select 1 from public.voiceup_individual_appeals a where a.id = p.appeal_id and a.withdrawn_at is null) then 'agreed' else 'withdrawn' end)
     else '{}'::jsonb end
$$;
create or replace function public.voiceup_list_authority_communications(p_workspace_id text, p_campaign_id text, p_filters jsonb default '{}', p_application text default 'voiceup')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_size integer := least(greatest(coalesce((p_filters->>'limit')::integer, 20), 1), 100); v_find text := nullif(btrim(left(p_filters->>'search', 200)), '');
  v_from date := nullif(p_filters->>'from', '')::date; v_to date := nullif(p_filters->>'to', '')::date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_after timestamptz; v_after_id uuid := nullif(p_filters->>'after', '')::uuid; v jsonb; v_export boolean := p_filters->'export' is not distinct from 'true'::jsonb; v_role text;
begin
  v_role := public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id);
  if v_find is not null then v_find := '%' || replace(replace(replace(v_find, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  if v_export then v_size := 2000; v_after_id := null; end if;
  if v_after_id is not null then
    select created_at into v_after from public.voiceup_authority_communications where id = v_after_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id and application_key = p_application;
    if v_after is null then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
  end if;
  with own as (select a from public.voiceup_authority_communications a where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id and a.application_key = p_application),
  matching as (select a from own where (nullif(p_filters->>'authority', '') is null or coalesce((a).authority_id, (a).authority->>'name') = p_filters->>'authority')
      and (nullif(p_filters->>'locale', '') is null or (a).locale = p_filters->>'locale') and (nullif(p_filters->>'channel', '') is null or (a).channel = p_filters->>'channel')
      and (v_from is null or ((a).created_at at time zone 'Asia/Kolkata')::date >= v_from) and (v_to is null or ((a).created_at at time zone 'Asia/Kolkata')::date <= v_to)
      and (v_find is null or (a).subject ilike v_find or (a).body ilike v_find or (a).authority::text ilike v_find or (a).contact ilike v_find)),
  chosen as (select a from matching where (nullif(p_filters->>'status', '') is null or (a).status = p_filters->>'status') and (p_filters->'due' is distinct from 'true'::jsonb or (a).follow_up_on <= v_today)),
  page as (select a from chosen where v_after_id is null or ((a).created_at, (a).id) < (v_after, v_after_id) order by (a).created_at desc, (a).id desc limit v_size + 1)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(public.voiceup_authority_communication_json(q.a, v_export) - 'participantConsent' order by (q.a).created_at desc, (q.a).id desc) from (select a from page order by (a).created_at desc, (a).id desc limit v_size) q), '[]'),
    'more', (select count(*) > v_size from page), 'total', (select count(*) from chosen), 'all', (select count(*) from own),
    'due', (select count(*) from matching where (a).follow_up_on <= v_today),
    'counts', coalesce((select jsonb_object_agg(status, n) from (select (a).status, count(*) n from matching group by (a).status) s), '{}'),
    'authorities', coalesce((select jsonb_agg(jsonb_build_object('id', k, 'name', n) order by n) from (select coalesce((a).authority_id, (a).authority->>'name') k, max((a).authority->>'name') n from own group by 1) z), '[]')) into v;
  if v_export then
    insert into public.voiceup_authority_communication_events (application_key, workspace_id, campaign_id, kind, actor_id, actor_role, request_key, detail)
      values (p_application, p_workspace_id, p_campaign_id, 'exported', auth.uid(), v_role, gen_random_uuid()::text, jsonb_build_object('records', jsonb_array_length(v->'items')));
  end if;
  return v;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then raise exception using errcode = '22023', message = 'authority_communication_invalid';
end $$;
drop function if exists public.voiceup_authority_summaries_due(text,text,text), public.voiceup_authority_signature_summary(text,text), public.voiceup_authority_communication_team(text,text),
  public.voiceup_authority_policy_json(public.voiceup_authority_communication_policies), public.voiceup_authority_communication_stage(public.voiceup_authority_communications);
do $$ begin
  if exists (select 1 from public.voiceup_authority_communications where drafted_by is not null or review_requested_at is not null or office_reference is not null or acknowledged_on is not null or escalated_on is not null
      or closed_on is not null or assigned_to is not null or evidence <> '[]' or summary_key is not null)
     or exists (select 1 from public.voiceup_authority_communication_policies)
     or exists (select 1 from public.voiceup_authority_communication_events where kind in ('approval_requested','approval_declined','acknowledged','reference_recorded','escalated','closed','reopened','assigned','evidence_added','summary_linked')) then
    raise notice 'The authority engagement holds records. Its columns and rules stay, without access.';
  else
    drop table public.voiceup_authority_communication_policies;
    drop index if exists public.voiceup_authority_communications_summary_idx, public.voiceup_authority_communications_assigned_idx;
    alter table public.voiceup_authority_communications drop column drafted_by, drop column review_requested_at, drop column review_requested_by, drop column office_reference, drop column acknowledged_on, drop column escalated_on,
      drop column escalated_to, drop column closed_on, drop column closed_outcome, drop column assigned_to, drop column evidence, drop column summary_key;
    alter table public.voiceup_authority_communication_events drop constraint voiceup_authority_communication_events_kind_check;
    alter table public.voiceup_authority_communication_events add constraint voiceup_authority_communication_events_kind_check check (kind in ('draft_saved','approved','app_opened','sent_recorded','reply_recorded','failure_recorded','retry_allowed',
      'follow_up_set','follow_up_done','withdrawn','imported','exported','queued','submitted_to_provider','delivered','failed'));
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
