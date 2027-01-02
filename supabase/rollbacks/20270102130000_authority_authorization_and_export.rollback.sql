-- Rollback for 20270102130000_authority_authorization_and_export.sql. Run it before the rollback of 20270102100000.
-- The four functions get their earlier text back, WITH THEIR EARLIER WEAKNESSES: use it only together with a corrected successor. The list of
-- rule changes is evidence and stays, closed to every browser role.
begin;
drop function if exists public.voiceup_export_authority_communications(text,text,uuid,jsonb,jsonb,text);
drop trigger if exists voiceup_authority_step_guard on public.voiceup_authority_communication_events;
drop function if exists public.voiceup_authority_step_guard();
create or replace function public.voiceup_save_authority_communication_policy(p_workspace_id text, p_campaign_id text, p_expected_revision integer, p_policy jsonb, p_application text default 'voiceup')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_role text := public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id); old public.voiceup_authority_communication_policies%rowtype; v_new public.voiceup_authority_communication_policies%rowtype; v_steps integer[];
begin
  if jsonb_typeof(coalesce(p_policy, 'null')) <> 'object' or octet_length(p_policy::text) > 4000 or jsonb_typeof(coalesce(p_policy->'milestones', '[]')) <> 'array' then raise exception using errcode = '22023', message = 'authority_policy_invalid'; end if;
  if v_role = 'campaign_admin' and exists (select 1 from public.voiceup_workspaces w, jsonb_array_elements(w.data->'campaigns') c where w.id = p_workspace_id and c->>'id' = p_campaign_id and c->'authorityLockedBySaas' = 'true'::jsonb) then
    raise exception using errcode = '42501', message = 'authority_policy_locked';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup-authority-communication:' || p_workspace_id || ':' || p_campaign_id, 0));
  select * into old from public.voiceup_authority_communication_policies where workspace_id = p_workspace_id and campaign_id = p_campaign_id and application_key = p_application for update;
  if coalesce(old.revision, 0) is distinct from p_expected_revision then raise exception using errcode = 'PT409', message = 'authority_policy_changed'; end if;
  select coalesce(array_agg(distinct x::integer order by x::integer), '{}') into v_steps from jsonb_array_elements_text(coalesce(p_policy->'milestones', '[]')) x;
  if exists (select 1 from unnest(v_steps) x where x < 1 or x > 100000000) then raise exception using errcode = '22023', message = 'authority_policy_invalid'; end if;
  if p_policy->'individualAllowed' is not distinct from 'true'::jsonb and not coalesce(old.individual_allowed, false) and v_role not in ('platform_owner','workspace_admin') then raise exception using errcode = '42501', message = 'authority_policy_individual_denied'; end if;
  insert into public.voiceup_authority_communication_policies as p (workspace_id, campaign_id, application_key, mode, milestones, every_days, starts_on, by_location, second_person, minimum_days, individual_allowed, updated_by)
    values (p_workspace_id, p_campaign_id, p_application, coalesce(p_policy->>'mode', 'manual'), v_steps, (p_policy->>'everyDays')::integer, nullif(p_policy->>'startsOn', '')::date, coalesce((p_policy->>'byLocation')::boolean, false),
      coalesce((p_policy->>'secondPerson')::boolean, false), coalesce((p_policy->>'minimumDays')::integer, 0), coalesce((p_policy->>'individualAllowed')::boolean, false), auth.uid())
    on conflict (workspace_id, campaign_id, application_key) do update set mode = excluded.mode, milestones = excluded.milestones, every_days = excluded.every_days, starts_on = excluded.starts_on, by_location = excluded.by_location,
      second_person = excluded.second_person, minimum_days = excluded.minimum_days, individual_allowed = excluded.individual_allowed, updated_by = auth.uid(), updated_at = clock_timestamp(), revision = p.revision + 1
    returning * into v_new;
  return public.voiceup_authority_policy_json(v_new);
exception when check_violation or not_null_violation or invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then raise exception using errcode = '22023', message = 'authority_policy_invalid';
end $$;
create or replace function public.voiceup_authority_engagement_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
declare rules public.voiceup_authority_communication_policies%rowtype;
begin
  if old.closed_on is not null and new.closed_on is not null
     and (new.status, new.sent_on, new.replied_on, new.follow_up_on, new.acknowledged_on, new.escalated_on) is distinct from (old.status, old.sent_on, old.replied_on, old.follow_up_on, old.acknowledged_on, old.escalated_on) then
    raise exception using errcode = '22023', message = 'authority_communication_closed';
  end if;
  if old.status = 'draft' and (new.subject, new.body, new.locale, new.channel, new.contact, new.authority_id, new.authority, new.copies, new.attachments)
     is distinct from (old.subject, old.body, old.locale, old.channel, old.contact, old.authority_id, old.authority, old.copies, old.attachments) then
    -- Other words need another look, and whoever wrote them is their author.
    new.drafted_by := auth.uid(); new.review_requested_at := null; new.review_requested_by := null;
  end if;
  if old.status = 'draft' and new.status = 'approved' then
    select * into rules from public.voiceup_authority_communication_policies where workspace_id = new.workspace_id and campaign_id = new.campaign_id and application_key = new.application_key;
    if found then
      if rules.second_person and coalesce(new.drafted_by, new.created_by) is not distinct from auth.uid() then
        raise exception using errcode = '42501', message = 'authority_communication_second_person';
      end if;
      if new.appeal_id is not null and not rules.individual_allowed then
        raise exception using errcode = '42501', message = 'authority_communication_individual_not_allowed';
      end if;
      if rules.minimum_days > 0 and exists (select 1 from public.voiceup_authority_communications d where d.workspace_id = new.workspace_id and d.campaign_id = new.campaign_id and d.application_key = new.application_key
          and d.id <> new.id and d.status not in ('draft','withdrawn','failed') and coalesce(d.authority_id, d.authority->>'name') = coalesce(new.authority_id, new.authority->>'name')
          and coalesce(d.approved_at, d.device_recorded_at) > clock_timestamp() - make_interval(days => rules.minimum_days)) then
        raise exception using errcode = 'PT409', message = 'authority_communication_too_soon';
      end if;
    end if;
  end if;
  return new;
end $$;
create or replace function public.voiceup_authority_communication_json(p public.voiceup_authority_communications, p_full boolean)
returns jsonb language sql stable set search_path = pg_catalog, public as $$
  select jsonb_build_object('id', p.id, 'campaignId', p.campaign_id, 'authorityId', p.authority_id, 'authority', p.authority, 'copies', p.copies,
    'channel', p.channel, 'contact', p.contact, 'contactState', p.contact_state, 'subject', p.subject, 'locale', p.locale, 'status', p.status,
    'revision', p.revision, 'attempts', p.attempts, 'provider', p.provider, 'providerReference', p.provider_reference, 'failure', p.failure,
    'origin', p.origin, 'deviceRecordedAt', p.device_recorded_at, 'createdAt', p.created_at, 'approvedAt', p.approved_at, 'sentOn', p.sent_on,
    'repliedOn', p.replied_on, 'followUpOn', p.follow_up_on, 'followUpNote', p.follow_up_note, 'updatedAt', p.updated_at, 'attachments', p.attachments,
    'stage', public.voiceup_authority_communication_stage(p), 'officeReference', p.office_reference, 'acknowledgedOn', p.acknowledged_on, 'escalatedOn', p.escalated_on, 'escalatedTo', p.escalated_to,
    'closedOn', p.closed_on, 'outcome', p.closed_outcome, 'reviewRequestedAt', case when p.status = 'draft' then p.review_requested_at end,
    'assignedTo', p.assigned_to, 'assignedName', (select u.email::text from auth.users u where u.id = p.assigned_to and exists (select 1 from public.voiceup_workspace_members m where m.workspace_id = p.workspace_id and m.user_id = p.assigned_to) limit 1),
    'evidence', p.evidence, 'summaryKey', p.summary_key)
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
      and (v_find is null or (a).subject ilike v_find or (a).body ilike v_find or (a).authority::text ilike v_find or (a).contact ilike v_find or (a).office_reference ilike v_find)),
  chosen as (select a from matching where (nullif(p_filters->>'status', '') is null or (a).status = p_filters->>'status')
      and (nullif(p_filters->>'stage', '') is null or public.voiceup_authority_communication_stage(a) = p_filters->>'stage') and (p_filters->'mine' is distinct from 'true'::jsonb or (a).assigned_to = auth.uid()) and (p_filters->'due' is distinct from 'true'::jsonb or (a).follow_up_on <= v_today)),
  page as (select a from chosen where v_after_id is null or ((a).created_at, (a).id) < (v_after, v_after_id) order by (a).created_at desc, (a).id desc limit v_size + 1)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(public.voiceup_authority_communication_json(q.a, v_export) - 'participantConsent' order by (q.a).created_at desc, (q.a).id desc) from (select a from page order by (a).created_at desc, (a).id desc limit v_size) q), '[]'),
    'more', (select count(*) > v_size from page), 'total', (select count(*) from chosen), 'all', (select count(*) from own),
    'due', (select count(*) from matching where (a).follow_up_on <= v_today),
    'counts', coalesce((select jsonb_object_agg(status, n) from (select (a).status, count(*) n from matching group by (a).status) s), '{}'),
    'stages', coalesce((select jsonb_object_agg(stage, n) from (select public.voiceup_authority_communication_stage(a) stage, count(*) n from matching group by 1) s), '{}'),
    'authorities', coalesce((select jsonb_agg(jsonb_build_object('id', k, 'name', n) order by n) from (select coalesce((a).authority_id, (a).authority->>'name') k, max((a).authority->>'name') n from own group by 1) z), '[]')) into v;
  if v_export then
    insert into public.voiceup_authority_communication_events (application_key, workspace_id, campaign_id, kind, actor_id, actor_role, request_key, detail)
      values (p_application, p_workspace_id, p_campaign_id, 'exported', auth.uid(), v_role, gen_random_uuid()::text, jsonb_build_object('records', jsonb_array_length(v->'items')));
  end if;
  return v;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then raise exception using errcode = '22023', message = 'authority_communication_invalid';
end $$;
notify pgrst, 'reload schema';
commit;
