-- What happens with a letter to an authority after it was written: who has to approve it, what the office confirmed, when it is taken
-- higher, who looks after it, when it is closed, and the rules a campaign sets for itself. Adds to 20270101010000; nothing is sent here.
--   * "Acknowledged" needs the office's own reference or a piece of evidence. "Delivered" still comes from a provider only.
--   * The rules are kept on the server and are checked there when a letter is approved.
--   * Signatures are counted, never listed. A district with fewer than ten signatures is not named.
begin;

alter table public.voiceup_authority_communications
  add column if not exists drafted_by uuid references auth.users(id) on delete restrict,
  add column if not exists review_requested_at timestamptz,
  add column if not exists review_requested_by uuid references auth.users(id) on delete restrict,
  add column if not exists office_reference text check (char_length(office_reference) between 1 and 200),
  add column if not exists acknowledged_on date,
  add column if not exists escalated_on date,
  add column if not exists escalated_to jsonb check (jsonb_typeof(escalated_to) = 'object'),
  add column if not exists closed_on date,
  add column if not exists closed_outcome text check (closed_outcome in ('accepted','partly_accepted','rejected','no_answer','other')),
  add column if not exists assigned_to uuid references auth.users(id) on delete restrict,
  add column if not exists evidence jsonb not null default '[]' check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 20),
  add column if not exists summary_key text check (summary_key ~ '^(milestone:[0-9]{1,9}|schedule:[0-9]{4}-[0-9]{2}-[0-9]{2})$');
create unique index if not exists voiceup_authority_communications_summary_idx on public.voiceup_authority_communications
  (workspace_id, campaign_id, application_key, summary_key, coalesce(authority_id, authority->>'name')) where summary_key is not null and status <> 'withdrawn';
create index if not exists voiceup_authority_communications_assigned_idx on public.voiceup_authority_communications (assigned_to) where assigned_to is not null;

alter table public.voiceup_authority_communication_events drop constraint if exists voiceup_authority_communication_events_kind_check;
alter table public.voiceup_authority_communication_events add constraint voiceup_authority_communication_events_kind_check check (kind in
  ('draft_saved','approved','app_opened','sent_recorded','reply_recorded','failure_recorded','retry_allowed','follow_up_set','follow_up_done','withdrawn','imported','exported',
   'queued','submitted_to_provider','delivered','failed','approval_requested','approval_declined','acknowledged','reference_recorded','escalated','closed','reopened','assigned','evidence_added','summary_linked'));

create table if not exists public.voiceup_authority_communication_policies (
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null check (char_length(campaign_id) between 1 and 256),
  application_key text not null default 'voiceup',
  mode text not null default 'manual' check (mode in ('manual','consolidated','milestone','scheduled')),
  milestones integer[] not null default '{}' check (cardinality(milestones) <= 20),
  every_days integer check (every_days between 1 and 365),
  starts_on date,
  by_location boolean not null default false,
  second_person boolean not null default false,
  minimum_days integer not null default 0 check (minimum_days between 0 and 365),
  individual_allowed boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  updated_by uuid not null references auth.users(id) on delete restrict,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id, campaign_id, application_key),
  check (mode <> 'milestone' or cardinality(milestones) > 0),
  check (mode <> 'scheduled' or (every_days is not null and starts_on is not null))
);
alter table public.voiceup_authority_communication_policies enable row level security;
alter table public.voiceup_authority_communication_policies force row level security;
revoke all on public.voiceup_authority_communication_policies from public, anon, authenticated, service_role;

-- One word for where a letter stands. It is read from the facts and is never written by anybody.
create or replace function public.voiceup_authority_communication_stage(p public.voiceup_authority_communications)
returns text language sql stable set search_path = pg_catalog, public as $$
  select case
    when p.status = 'withdrawn' then 'withdrawn'
    when p.status = 'draft' then case when p.review_requested_at is null then 'draft' else 'awaiting_approval' end
    when p.closed_on is not null then 'closed'
    when p.status = 'failed' then 'failed'
    when p.follow_up_on <= (now() at time zone 'Asia/Kolkata')::date then 'follow_up_due'
    when p.escalated_on is not null then 'escalated'
    when p.replied_on is not null then 'response_received'
    when p.acknowledged_on is not null then 'acknowledged'
    when p.status = 'recorded_manually' then 'manually_submitted'
    when p.status = 'submitted_to_provider' then 'sent'
    else p.status end
$$;

-- Runs for every writer, also for the earlier functions, which stay as they are.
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
drop trigger if exists voiceup_authority_engagement_guard on public.voiceup_authority_communications;
create trigger voiceup_authority_engagement_guard before update on public.voiceup_authority_communications
  for each row execute function public.voiceup_authority_engagement_guard();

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

-- Counts of a campaign's signatures for a summary. No name, no contact, and no district that would point to a few people.
create or replace function public.voiceup_authority_signature_summary(p_workspace_id text, p_campaign_id text)
returns jsonb language sql stable set search_path = pg_catalog, public as $$
  with s as (select value from public.voiceup_workspaces w, jsonb_array_elements(case when jsonb_typeof(w.data->'signers') = 'array' then w.data->'signers' else '[]' end)
      where w.id = p_workspace_id and value->>'campaignId' = p_campaign_id),
  places as (select btrim(value->>'district') district, count(*) n from s where value->>'status' = 'verified' and nullif(btrim(value->>'district'), '') is not null group by 1)
  select jsonb_build_object('verified', (select count(*) from s where value->>'status' = 'verified'), 'waiting', (select count(*) from s where value->>'status' = 'pending'),
    'districts', coalesce((select jsonb_agg(jsonb_build_object('name', district, 'count', n) order by n desc, district) from places where n >= 10), '[]'),
    'districtsNotNamed', (select count(*) from places where n < 10), 'on', (now() at time zone 'Asia/Kolkata')::date)
$$;

-- The summaries that the campaign's own rules ask for now and that nobody has begun yet.
create or replace function public.voiceup_authority_summaries_due(p_workspace_id text, p_campaign_id text, p_application text)
returns jsonb language plpgsql stable set search_path = pg_catalog, public as $$
declare rules public.voiceup_authority_communication_policies%rowtype; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_verified integer; v_start date; v_due jsonb := '[]';
begin
  select * into rules from public.voiceup_authority_communication_policies where workspace_id = p_workspace_id and campaign_id = p_campaign_id and application_key = p_application;
  if not found then return v_due; end if;
  if rules.mode = 'milestone' then
    v_verified := (public.voiceup_authority_signature_summary(p_workspace_id, p_campaign_id)->>'verified')::integer;
    select coalesce(jsonb_agg(jsonb_build_object('key', 'milestone:' || m, 'milestone', m) order by m), '[]') into v_due from unnest(rules.milestones) m where m <= v_verified
      and not exists (select 1 from public.voiceup_authority_communications c where c.workspace_id = p_workspace_id and c.campaign_id = p_campaign_id and c.application_key = p_application and c.summary_key = 'milestone:' || m and c.status <> 'withdrawn');
  elsif rules.mode = 'scheduled' and v_today >= rules.starts_on then
    v_start := rules.starts_on + ((v_today - rules.starts_on) / rules.every_days) * rules.every_days;
    if not exists (select 1 from public.voiceup_authority_communications c where c.workspace_id = p_workspace_id and c.campaign_id = p_campaign_id and c.application_key = p_application and c.summary_key = 'schedule:' || v_start and c.status <> 'withdrawn') then
      v_due := jsonb_build_array(jsonb_build_object('key', 'schedule:' || v_start, 'on', v_start));
    end if;
  end if;
  return v_due;
end $$;

-- Who may look after a letter: the people who may open this history.
create or replace function public.voiceup_authority_communication_team(p_workspace_id text, p_campaign_id text)
returns table (user_id uuid, email text) language sql stable set search_path = pg_catalog, public as $$
  select m.user_id, max(u.email::text) from public.voiceup_workspace_members m join auth.users u on u.id = m.user_id where m.workspace_id = p_workspace_id and m.active and m.user_id is not null
    and (m.role in ('platform_owner','workspace_admin') or exists (select 1 from public.workspace_resource_members r where r.workspace_id = p_workspace_id and r.application_key = 'voiceup' and r.resource_type = 'campaign'
      and r.resource_id = p_campaign_id and r.user_id = m.user_id and r.role = 'campaign_admin' and r.active))
  group by m.user_id
$$;

create or replace function public.voiceup_advance_authority_communication(
  p_workspace_id text, p_campaign_id text, p_action text, p_id uuid, p_expected_revision integer, p_request_id uuid, p_input jsonb default '{}', p_application text default 'voiceup'
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_role text := public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id); r public.voiceup_authority_communications%rowtype; w jsonb; c jsonb; f jsonb; v_to jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date; v_on date; v_note text := nullif(btrim(p_input->>'note'), ''); v_ref text := nullif(btrim(p_input->>'reference'), ''); v_link text := nullif(btrim(p_input->>'link'), '');
  v_kind text; v_detail jsonb := '{}'; v_item jsonb; v_person uuid;
begin
  if p_id is null or p_request_id is null or p_action is null or jsonb_typeof(coalesce(p_input, 'null')) <> 'object' or octet_length(p_input::text) > 20000
     or p_action not in ('request_approval','decline_approval','acknowledge','set_reference','escalate','close','reopen','assign','add_evidence','link_summary')
     or coalesce(char_length(v_note), 0) > 500 or coalesce(char_length(v_ref), 0) > 200 then
    raise exception using errcode = '22023', message = 'authority_communication_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup-authority-communication:' || p_workspace_id || ':' || p_campaign_id, 0));
  select * into r from public.voiceup_authority_communications where id = p_id for update;
  if not found or (r.workspace_id, r.campaign_id, r.application_key) is distinct from (p_workspace_id, p_campaign_id, p_application) then
    raise exception using errcode = '42501', message = 'authority_communication_denied';
  end if;
  if exists (select 1 from public.voiceup_authority_communication_events e where e.workspace_id = p_workspace_id and e.campaign_id = p_campaign_id and e.request_key = p_request_id::text) then
    if not exists (select 1 from public.voiceup_authority_communication_events e where e.communication_id = p_id and e.request_key = p_request_id::text) then raise exception using errcode = '22023', message = 'authority_communication_replay_mismatch'; end if;
    return public.voiceup_authority_communication_json(r, true); -- the same click, answered again
  end if;
  if r.revision is distinct from p_expected_revision then raise exception using errcode = 'PT409', message = 'authority_communication_changed'; end if;
  if (select count(*) from public.voiceup_authority_communication_events e where e.actor_id = auth.uid() and e.created_at > clock_timestamp() - interval '1 minute') >= 20 then
    raise exception using errcode = 'PT429', message = 'authority_communication_too_fast';
  end if;
  if r.closed_on is not null and p_action not in ('reopen','add_evidence','assign') then raise exception using errcode = '22023', message = 'authority_communication_closed'; end if;
  if (p_action in ('request_approval','decline_approval','link_summary') and r.status <> 'draft') or (p_action = 'decline_approval' and r.review_requested_at is null)
     or (p_action in ('acknowledge','set_reference') and r.status not in ('recorded_manually','submitted_to_provider','delivered'))
     or (p_action in ('escalate','close') and r.status in ('draft','withdrawn')) or (p_action = 'reopen' and r.closed_on is null) then
    raise exception using errcode = '22023', message = 'authority_communication_step_not_possible';
  end if;
  if p_action in ('acknowledge','escalate','close') then
    if coalesce(p_input->>'on', '') !~ '^\d{4}-\d\d-\d\d$' then raise exception using errcode = '22023', message = 'authority_communication_date'; end if;
    v_on := (p_input->>'on')::date;
    if v_on > v_today or v_on < date '2000-01-01' or (p_action = 'acknowledge' and v_on < r.sent_on) then raise exception using errcode = '22023', message = 'authority_communication_date'; end if;
  end if;
  if p_action in ('escalate','add_evidence','acknowledge') then
    select data into strict w from public.voiceup_workspaces where id = p_workspace_id;
    select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id' = p_campaign_id;
  end if;
  -- A document of the campaign, or the https address of the place where the original is kept.
  if p_action in ('add_evidence','acknowledge') and (nullif(p_input->>'documentId', '') is not null or v_link is not null) then
    if nullif(p_input->>'documentId', '') is not null then
      select value into f from jsonb_array_elements(case when jsonb_typeof(c->'campaignMedia') = 'array' then c->'campaignMedia' else '[]' end) where value->>'id' = p_input->>'documentId';
      if f is null then raise exception using errcode = '22023', message = 'authority_communication_document_unknown'; end if;
    elsif v_link !~ '^https://[^\s/@]+(/\S*)?$' or char_length(v_link) > 500 then raise exception using errcode = '22023', message = 'authority_communication_evidence_invalid'; end if;
    v_item := jsonb_strip_nulls(jsonb_build_object('documentId', f->>'id', 'name', left(coalesce(f->>'name', v_note, v_link), 300), 'link', case when f is null then v_link end, 'addedOn', v_today));
    if jsonb_array_length(r.evidence) >= 20 then raise exception using errcode = '22023', message = 'authority_communication_evidence_full'; end if;
  end if;

  case p_action
  when 'request_approval' then
    update public.voiceup_authority_communications set review_requested_at = clock_timestamp(), review_requested_by = auth.uid() where id = p_id; v_kind := 'approval_requested';
  when 'decline_approval' then
    if v_note is null then raise exception using errcode = '22023', message = 'authority_communication_reason_needed'; end if;
    update public.voiceup_authority_communications set review_requested_at = null, review_requested_by = null where id = p_id; v_kind := 'approval_declined';
  when 'acknowledge' then
    if v_ref is null and v_item is null then raise exception using errcode = '22023', message = 'authority_communication_evidence_needed'; end if;
    update public.voiceup_authority_communications set acknowledged_on = v_on, office_reference = coalesce(v_ref, office_reference), evidence = evidence || case when v_item is null then '[]'::jsonb else jsonb_build_array(v_item) end where id = p_id;
    v_kind := 'acknowledged'; v_detail := jsonb_strip_nulls(jsonb_build_object('reference', v_ref, 'evidence', v_item->>'name'));
  when 'set_reference' then
    if v_ref is null then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
    update public.voiceup_authority_communications set office_reference = v_ref where id = p_id; v_kind := 'reference_recorded'; v_detail := jsonb_build_object('reference', v_ref);
  when 'escalate' then
    if p_input->>'authorityId' is not distinct from r.authority_id then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
    v_to := jsonb_build_object('id', p_input->>'authorityId') || public.voiceup_authority_communication_office_json(public.voiceup_authority_communication_office(w, p_input->>'authorityId'));
    update public.voiceup_authority_communications set escalated_on = v_on, escalated_to = v_to, follow_up_on = null, follow_up_note = null where id = p_id; v_kind := 'escalated'; v_detail := jsonb_build_object('to', v_to->>'name');
  when 'close' then
    if coalesce(p_input->>'outcome', '') not in ('accepted','partly_accepted','rejected','no_answer','other') then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
    update public.voiceup_authority_communications set closed_on = v_on, closed_outcome = p_input->>'outcome', follow_up_on = null, follow_up_note = null where id = p_id; v_kind := 'closed'; v_detail := jsonb_build_object('outcome', p_input->>'outcome');
  when 'reopen' then
    update public.voiceup_authority_communications set closed_on = null, closed_outcome = null where id = p_id; v_kind := 'reopened';
  when 'assign' then
    v_person := nullif(p_input->>'person', '')::uuid;
    if v_person is not null and not exists (select 1 from public.voiceup_authority_communication_team(p_workspace_id, p_campaign_id) t where t.user_id = v_person) then raise exception using errcode = '22023', message = 'authority_communication_person_unknown'; end if;
    update public.voiceup_authority_communications set assigned_to = v_person where id = p_id; v_kind := 'assigned';
    v_detail := jsonb_strip_nulls(jsonb_build_object('to', (select t.email from public.voiceup_authority_communication_team(p_workspace_id, p_campaign_id) t where t.user_id = v_person)));
  when 'add_evidence' then
    if v_item is null then raise exception using errcode = '22023', message = 'authority_communication_evidence_needed'; end if;
    update public.voiceup_authority_communications set evidence = evidence || jsonb_build_array(v_item) where id = p_id; v_kind := 'evidence_added'; v_detail := jsonb_build_object('evidence', v_item->>'name');
  else
    if not exists (select 1 from jsonb_array_elements(public.voiceup_authority_summaries_due(p_workspace_id, p_campaign_id, p_application)) d where d->>'key' = p_input->>'key') then raise exception using errcode = '22023', message = 'authority_communication_summary_not_due'; end if;
    update public.voiceup_authority_communications set summary_key = p_input->>'key' where id = p_id; v_kind := 'summary_linked'; v_detail := jsonb_build_object('summary', p_input->>'key');
  end case;
  update public.voiceup_authority_communications set revision = revision + 1, updated_at = clock_timestamp() where id = p_id;
  insert into public.voiceup_authority_communication_events (communication_id, application_key, workspace_id, campaign_id, kind, actor_id, actor_role, request_key, occurred_on, detail)
    values (p_id, p_application, p_workspace_id, p_campaign_id, v_kind, auth.uid(), v_role, p_request_id::text, v_on, v_detail || case when v_note is null then '{}'::jsonb else jsonb_build_object('note', v_note) end);
  select * into r from public.voiceup_authority_communications where id = p_id;
  return public.voiceup_authority_communication_json(r, true);
exception when no_data_found or too_many_rows then raise exception using errcode = '42501', message = 'authority_communication_denied';
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then raise exception using errcode = '22023', message = 'authority_communication_invalid';
end $$;

create or replace function public.voiceup_authority_policy_json(p public.voiceup_authority_communication_policies)
returns jsonb language sql immutable set search_path = pg_catalog, public as $$
  select jsonb_build_object('mode', coalesce(p.mode, 'manual'), 'milestones', to_jsonb(coalesce(p.milestones, '{}')), 'everyDays', p.every_days, 'startsOn', p.starts_on, 'byLocation', coalesce(p.by_location, false),
    'secondPerson', coalesce(p.second_person, false), 'minimumDays', coalesce(p.minimum_days, 0), 'individualAllowed', coalesce(p.individual_allowed, false), 'revision', coalesce(p.revision, 0))
$$;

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

create or replace function public.voiceup_authority_engagement_overview(p_workspace_id text, p_campaign_id text, p_application text default 'voiceup')
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare rules public.voiceup_authority_communication_policies%rowtype; v_today date := (now() at time zone 'Asia/Kolkata')::date; v jsonb;
begin
  perform public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id);
  select * into rules from public.voiceup_authority_communication_policies where workspace_id = p_workspace_id and campaign_id = p_campaign_id and application_key = p_application;
  with own as (select a, public.voiceup_authority_communication_stage(a) stage from public.voiceup_authority_communications a where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id and a.application_key = p_application and a.status <> 'withdrawn')
  select jsonb_build_object(
    'stages', coalesce((select jsonb_object_agg(stage, n) from (select stage, count(*) n from own group by 1) x), '{}'),
    'offices', coalesce((select jsonb_agg(o order by o->>'last' desc nulls last, o->>'name') from (select jsonb_build_object('id', coalesce((a).authority_id, (a).authority->>'name'), 'name', max((a).authority->>'name'), 'letters', count(*) filter (where (a).status <> 'draft'),
        'sent', count((a).sent_on), 'acknowledged', count((a).acknowledged_on), 'answered', count((a).replied_on), 'open', count(*) filter (where stage not in ('closed','draft','awaiting_approval')), 'last', max(greatest((a).sent_on, (a).acknowledged_on, (a).replied_on))) o
      from own group by coalesce((a).authority_id, (a).authority->>'name')) y), '[]'),
    'next', coalesce((select jsonb_agg(jsonb_build_object('id', (a).id, 'subject', (a).subject, 'office', (a).authority->>'name', 'on', (a).follow_up_on, 'note', (a).follow_up_note, 'late', (a).follow_up_on < v_today) order by (a).follow_up_on, (a).id)
      from (select a from own where (a).follow_up_on is not null order by (a).follow_up_on, (a).id limit 10) z), '[]'),
    'mine', (select count(*) from own where (a).assigned_to = auth.uid() and stage <> 'closed')) into v;
  return v || jsonb_build_object('policy', public.voiceup_authority_policy_json(rules), 'summariesDue', public.voiceup_authority_summaries_due(p_workspace_id, p_campaign_id, p_application),
    'signatures', public.voiceup_authority_signature_summary(p_workspace_id, p_campaign_id),
    'team', coalesce((select jsonb_agg(jsonb_build_object('id', t.user_id, 'name', t.email, 'you', t.user_id = auth.uid()) order by t.email) from public.voiceup_authority_communication_team(p_workspace_id, p_campaign_id) t), '[]'));
end $$;

revoke all on function public.voiceup_authority_communication_stage(public.voiceup_authority_communications), public.voiceup_authority_engagement_guard(), public.voiceup_authority_signature_summary(text,text),
  public.voiceup_authority_summaries_due(text,text,text), public.voiceup_authority_communication_team(text,text), public.voiceup_authority_policy_json(public.voiceup_authority_communication_policies),
  public.voiceup_advance_authority_communication(text,text,text,uuid,integer,uuid,jsonb,text), public.voiceup_save_authority_communication_policy(text,text,integer,jsonb,text),
  public.voiceup_authority_engagement_overview(text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.voiceup_advance_authority_communication(text,text,text,uuid,integer,uuid,jsonb,text), public.voiceup_save_authority_communication_policy(text,text,integer,jsonb,text),
  public.voiceup_authority_engagement_overview(text,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
