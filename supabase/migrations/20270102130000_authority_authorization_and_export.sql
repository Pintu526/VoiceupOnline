-- Corrects 20270102100000 without rewriting it. Forward only; no letter, step or rule that exists is changed.
--   * Rules of a campaign: each value must have its JSON type. Before, the text "true" passed the administrator check and was then stored as true.
--     A campaign administrator can make the rules stricter, not take a check off themselves. Every change is kept with its author.
--   * A letter of a single supporter is handed in by that supporter ("I will submit it myself"). No role can approve, open or record one for
--     them, with or without a saved rule, and its words are never handed out.
--   * The complete history can be read in pages. A page that no longer fits the others is refused instead of leaving something out.
begin;

create table if not exists public.voiceup_authority_policy_changes (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null, application_key text not null, revision integer not null,
  actor_id uuid not null references auth.users(id) on delete restrict, actor_role text not null,
  before_rules jsonb, after_rules jsonb not null, created_at timestamptz not null default clock_timestamp()
);
create index if not exists voiceup_authority_policy_changes_idx on public.voiceup_authority_policy_changes (workspace_id, campaign_id, application_key, created_at);
alter table public.voiceup_authority_policy_changes enable row level security;
alter table public.voiceup_authority_policy_changes force row level security;
revoke all on public.voiceup_authority_policy_changes from public, anon, authenticated, service_role;
create or replace function public.voiceup_authority_policy_change_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin raise exception using errcode = '42501', message = 'authority_communication_history_is_permanent'; end $$;
drop trigger if exists voiceup_authority_policy_change_guard on public.voiceup_authority_policy_changes;
create trigger voiceup_authority_policy_change_guard before update or delete on public.voiceup_authority_policy_changes for each row execute function public.voiceup_authority_policy_change_guard();

create or replace function public.voiceup_save_authority_communication_policy(p_workspace_id text, p_campaign_id text, p_expected_revision integer, p_policy jsonb, p_application text default 'voiceup')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_role text := public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id); old public.voiceup_authority_communication_policies%rowtype; n public.voiceup_authority_communication_policies%rowtype; k text; v jsonb;
begin
  if jsonb_typeof(coalesce(p_policy, 'null')) <> 'object' or octet_length(p_policy::text) > 4000 then raise exception using errcode = '22023', message = 'authority_policy_invalid'; end if;
  -- Every value has one JSON type. "true" as a text, 1, null, a list or a name that is not known here is refused, before anything is converted.
  for k, v in select key, value from jsonb_each(p_policy) loop
    if not coalesce(case
      when k in ('byLocation','secondPerson','individualAllowed') then jsonb_typeof(v) = 'boolean'
      when k = 'mode' then jsonb_typeof(v) = 'string'
      when k = 'minimumDays' then jsonb_typeof(v) = 'number' and v::text ~ '^[0-9]{1,3}$'
      when k = 'everyDays' then v = 'null'::jsonb or (jsonb_typeof(v) = 'number' and v::text ~ '^[0-9]{1,3}$')
      when k = 'startsOn' then v = 'null'::jsonb or (jsonb_typeof(v) = 'string' and v #>> '{}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
      when k = 'milestones' then case when jsonb_typeof(v) = 'array' then not exists (select 1 from jsonb_array_elements(v) m where jsonb_typeof(m) <> 'number' or m::text !~ '^[0-9]{1,9}$' or m::text::bigint not between 1 and 100000000) else false end
      else false end, false) then
      raise exception using errcode = '22023', message = 'authority_policy_invalid';
    end if;
  end loop;
  if v_role = 'campaign_admin' and not exists (select 1 from public.voiceup_workspaces w, jsonb_array_elements(w.data->'campaigns') c where w.id = p_workspace_id and c->>'id' = p_campaign_id and coalesce(c->'authorityLockedBySaas', 'false') in ('false', 'null')) then
    raise exception using errcode = '42501', message = 'authority_policy_locked'; -- also when the campaign or its lock cannot be read
  end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup-authority-communication:' || p_workspace_id || ':' || p_campaign_id, 0));
  select * into old from public.voiceup_authority_communication_policies where workspace_id = p_workspace_id and campaign_id = p_campaign_id and application_key = p_application for update;
  if coalesce(old.revision, 0) is distinct from p_expected_revision then raise exception using errcode = 'PT409', message = 'authority_policy_changed'; end if;
  -- What was not sent stays as it is. Without a saved rule the safe value is used.
  n.mode := coalesce(p_policy->>'mode', old.mode, 'manual');
  n.milestones := case when p_policy ? 'milestones' then (select coalesce(array_agg(distinct x::integer order by x::integer), '{}') from jsonb_array_elements_text(p_policy->'milestones') x) else coalesce(old.milestones, '{}') end;
  n.every_days := case when p_policy ? 'everyDays' then (p_policy->>'everyDays')::integer else old.every_days end;
  n.starts_on := case when p_policy ? 'startsOn' then (p_policy->>'startsOn')::date else old.starts_on end;
  n.by_location := coalesce((p_policy->'byLocation')::boolean, old.by_location, false);
  n.second_person := coalesce((p_policy->'secondPerson')::boolean, old.second_person, false);
  n.minimum_days := coalesce((p_policy->'minimumDays')::integer, old.minimum_days, 0);
  n.individual_allowed := coalesce((p_policy->'individualAllowed')::boolean, old.individual_allowed, false);
  if v_role not in ('platform_owner','workspace_admin') then
    if n.individual_allowed and not coalesce(old.individual_allowed, false) then raise exception using errcode = '42501', message = 'authority_policy_individual_denied'; end if;
    -- A campaign administrator may make the rules stricter. Taking away a check on oneself is for an administrator of the workspace.
    if (coalesce(old.second_person, false) and not n.second_person) or n.minimum_days < coalesce(old.minimum_days, 0) then raise exception using errcode = '42501', message = 'authority_policy_loosening_denied'; end if;
  end if;
  insert into public.voiceup_authority_communication_policies as p (workspace_id, campaign_id, application_key, mode, milestones, every_days, starts_on, by_location, second_person, minimum_days, individual_allowed, updated_by)
    values (p_workspace_id, p_campaign_id, p_application, n.mode, n.milestones, n.every_days, n.starts_on, n.by_location, n.second_person, n.minimum_days, n.individual_allowed, auth.uid())
    on conflict (workspace_id, campaign_id, application_key) do update set mode = excluded.mode, milestones = excluded.milestones, every_days = excluded.every_days, starts_on = excluded.starts_on, by_location = excluded.by_location,
      second_person = excluded.second_person, minimum_days = excluded.minimum_days, individual_allowed = excluded.individual_allowed, updated_by = auth.uid(), updated_at = clock_timestamp(), revision = p.revision + 1
    returning * into n;
  insert into public.voiceup_authority_policy_changes (workspace_id, campaign_id, application_key, revision, actor_id, actor_role, before_rules, after_rules)
    values (p_workspace_id, p_campaign_id, p_application, n.revision, auth.uid(), v_role, case when old.revision is null then null else public.voiceup_authority_policy_json(old) end, public.voiceup_authority_policy_json(n));
  return public.voiceup_authority_policy_json(n);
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
  if old.appeal_id is distinct from new.appeal_id then -- the letter of a supporter never turns into one of the campaign, or the other way round
    raise exception using errcode = '42501', message = 'authority_communication_individual_not_allowed';
  end if;
  if old.status = 'draft' and new.status = 'approved' then
    if new.channel = 'government_portal' and new.contact is null then
      raise exception using errcode = '22023', message = 'authority_communication_contact_invalid'; -- a letter without a destination stays a draft
    end if;
    select * into rules from public.voiceup_authority_communication_policies where workspace_id = new.workspace_id and campaign_id = new.campaign_id and application_key = new.application_key;
    if found then
      if rules.second_person and coalesce(new.drafted_by, new.created_by) is not distinct from auth.uid() then
        raise exception using errcode = '42501', message = 'authority_communication_second_person';
      end if;
      if rules.minimum_days > 0 and exists (select 1 from public.voiceup_authority_communications d where d.workspace_id = new.workspace_id and d.campaign_id = new.campaign_id and d.application_key = new.application_key
          and d.id <> new.id and d.status not in ('draft','withdrawn','failed') and (d.authority_id = new.authority_id or lower(btrim(d.authority->>'name')) = lower(btrim(new.authority->>'name')))
          and coalesce(d.approved_at, d.device_recorded_at) > clock_timestamp() - make_interval(days => rules.minimum_days)) then
        raise exception using errcode = 'PT409', message = 'authority_communication_too_soon';
      end if;
    end if;
  end if;
  return new;
end $$;

-- Every step of a letter writes one line of history. Here a step is stopped that nobody may do, whichever function it comes from.
create or replace function public.voiceup_authority_step_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
declare c public.voiceup_authority_communications%rowtype; rules public.voiceup_authority_communication_policies%rowtype;
begin
  if new.communication_id is null or new.kind not in ('draft_saved','approved','approval_requested','app_opened','sent_recorded','retry_allowed','queued','submitted_to_provider','delivered') then return new; end if;
  select * into c from public.voiceup_authority_communications where id = new.communication_id;
  if c.appeal_id is not null then
    raise exception using errcode = '42501', message = 'authority_communication_individual_not_allowed';
  end if;
  -- A record brought over from a device was never approved here. Where the campaign asks for a second person or for days in between, a new letter is needed.
  if c.origin = 'device' and c.approved_at is null and new.kind in ('app_opened','sent_recorded','retry_allowed') then
    select * into rules from public.voiceup_authority_communication_policies where workspace_id = c.workspace_id and campaign_id = c.campaign_id and application_key = c.application_key;
    if coalesce(rules.second_person, false) or coalesce(rules.minimum_days, 0) > 0 then raise exception using errcode = '42501', message = 'authority_communication_second_person'; end if;
  end if;
  return new;
end $$;
drop trigger if exists voiceup_authority_step_guard on public.voiceup_authority_communication_events;
create trigger voiceup_authority_step_guard before insert on public.voiceup_authority_communication_events for each row execute function public.voiceup_authority_step_guard();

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
  || case when p.appeal_id is null then '{}'::jsonb else jsonb_build_object('subject', '', 'contact', null, 'attachments', '[]'::jsonb, 'individual', true) || case when p_full then jsonb_build_object('body', '') else '{}'::jsonb end end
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
      and (v_find is null or (a).authority::text ilike v_find or ((a).appeal_id is null and ((a).subject ilike v_find or (a).body ilike v_find or (a).contact ilike v_find)) or (a).office_reference ilike v_find)),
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
  if v_export and (v->>'total')::bigint > v_size then -- an older page would hand out a part as if it were all
    raise exception using errcode = '22023', message = 'authority_communication_export_too_large';
  end if;
  if v_export then
    insert into public.voiceup_authority_communication_events (application_key, workspace_id, campaign_id, kind, actor_id, actor_role, request_key, detail)
      values (p_application, p_workspace_id, p_campaign_id, 'exported', auth.uid(), v_role, gen_random_uuid()::text, jsonb_build_object('records', jsonb_array_length(v->'items')));
  end if;
  return v;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then raise exception using errcode = '22023', message = 'authority_communication_invalid';
end $$;

-- The whole history of a campaign in pages, newest first, with the filters of the list. `marker` stands for the state of the history: every change
-- raises the revision of a letter, so the same marker means that nothing was added or changed. With another marker the export begins again.
create or replace function public.voiceup_export_authority_communications(p_workspace_id text, p_campaign_id text, p_export_id uuid, p_filters jsonb default '{}', p_page jsonb default '{}', p_application text default 'voiceup')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_role text := public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id); v_text boolean := p_page->'text' is not distinct from 'true'::jsonb; v_size integer;
  v_find text := nullif(btrim(left(p_filters->>'search', 200)), ''); v_from date := nullif(p_filters->>'from', '')::date; v_to date := nullif(p_filters->>'to', '')::date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_after_id uuid := nullif(p_page->>'after', '')::uuid; v_after timestamptz; v_marker text; v jsonb; v_total bigint; v_first boolean;
begin
  if p_export_id is null or jsonb_typeof(coalesce(p_filters, 'null')) <> 'object' or jsonb_typeof(coalesce(p_page, 'null')) <> 'object' then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
  v_size := least(greatest(coalesce((p_page->>'size')::integer, 500), 1), case when v_text then 100 else 500 end); -- pages with the text of the letters are smaller
  v_first := v_after_id is null;
  if v_find is not null then v_find := '%' || replace(replace(replace(v_find, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  select count(*) || '.' || coalesce(sum(a.revision), 0) || '.' || v_today into v_marker from public.voiceup_authority_communications a where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id and a.application_key = p_application;
  if not v_first and p_page->>'marker' is distinct from v_marker then raise exception using errcode = 'PT409', message = 'authority_communication_export_changed'; end if;
  if not v_first then
    select created_at into v_after from public.voiceup_authority_communications where id = v_after_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id and application_key = p_application;
    if v_after is null then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
  end if;
  with own as (select a from public.voiceup_authority_communications a where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id and a.application_key = p_application),
  matching as (select a from own where (nullif(p_filters->>'authority', '') is null or coalesce((a).authority_id, (a).authority->>'name') = p_filters->>'authority')
      and (nullif(p_filters->>'locale', '') is null or (a).locale = p_filters->>'locale') and (nullif(p_filters->>'channel', '') is null or (a).channel = p_filters->>'channel')
      and (v_from is null or ((a).created_at at time zone 'Asia/Kolkata')::date >= v_from) and (v_to is null or ((a).created_at at time zone 'Asia/Kolkata')::date <= v_to)
      and (v_find is null or (a).authority::text ilike v_find or ((a).appeal_id is null and ((a).subject ilike v_find or (a).body ilike v_find or (a).contact ilike v_find)) or (a).office_reference ilike v_find)),
  chosen as (select a from matching where (nullif(p_filters->>'status', '') is null or (a).status = p_filters->>'status')
      and (nullif(p_filters->>'stage', '') is null or public.voiceup_authority_communication_stage(a) = p_filters->>'stage') and (p_filters->'mine' is distinct from 'true'::jsonb or (a).assigned_to = auth.uid()) and (p_filters->'due' is distinct from 'true'::jsonb or (a).follow_up_on <= v_today)),
  page as (select a from chosen where v_first or ((a).created_at, (a).id) < (v_after, v_after_id) order by (a).created_at desc, (a).id desc limit v_size + 1),
  given as (select a from page order by (a).created_at desc, (a).id desc limit v_size)
  select jsonb_build_object('items', coalesce((select jsonb_agg(public.voiceup_authority_communication_json(a, v_text) - 'participantConsent' order by (a).created_at desc, (a).id desc) from given), '[]'),
    'more', (select count(*) > v_size from page), 'total', (select count(*) from chosen), 'marker', v_marker) into v;
  v_total := (v->>'total')::bigint;
  -- Who took what out, when it began and when it was complete. An export that was stopped has only the first line.
  insert into public.voiceup_authority_communication_events (application_key, workspace_id, campaign_id, kind, actor_id, actor_role, request_key, detail)
    select p_application, p_workspace_id, p_campaign_id, 'exported', auth.uid(), v_role, 'export:' || p_export_id || ':' || s.step, jsonb_build_object('export', p_export_id, 'step', s.step, 'records', v_total, 'text', v_text)
    from (values ('begun', v_first), ('finished', not (v->>'more')::boolean)) s(step, wanted) where s.wanted
    on conflict (workspace_id, campaign_id, request_key) do nothing;
  return v;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then raise exception using errcode = '22023', message = 'authority_communication_invalid';
end $$;

revoke all on function public.voiceup_authority_policy_change_guard(), public.voiceup_authority_step_guard(), public.voiceup_export_authority_communications(text,text,uuid,jsonb,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.voiceup_export_authority_communications(text,text,uuid,jsonb,jsonb,text) to authenticated;
notify pgrst, 'reload schema';
commit;
