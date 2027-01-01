-- Business OS service: a lasting record of what was said to an authority, by whom, with whose approval and with what outcome.
--   * Not an outbox. voiceup_notification_outbox writes to registered VoiceUp users only; an authority is not one.
--   * A browser can record a draft, an approval, that an app was opened, and what a person reports. It can never record that a
--     message was queued, handed to a provider or delivered. Only the server does, with the provider's own reference.
--   * Access is the campaign role that Campaign Studio already uses. The tables are closed to every browser role.
-- No provider is connected by this migration and nothing is sent.
begin;

create table if not exists public.voiceup_authority_communications (
  id uuid primary key,
  application_key text not null default 'voiceup' check (application_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null check (char_length(campaign_id) between 1 and 256),
  authority_id text check (char_length(authority_id) <= 256),
  authority jsonb not null check (jsonb_typeof(authority) = 'object' and char_length(btrim(authority->>'name')) between 1 and 300),
  copies jsonb not null default '[]' check (jsonb_typeof(copies) = 'array' and jsonb_array_length(copies) <= 50),
  channel text not null check (channel in ('official_email','whatsapp','sms','facebook','instagram','x','telegram','government_portal','physical_submission','qr','public_link')),
  contact text check (char_length(contact) <= 500),
  contact_state text not null check (contact_state in ('not_needed','verified','review_due','in_use','typed')),
  subject text not null check (char_length(subject) between 1 and 500),
  body text not null check (char_length(body) between 1 and 12000),
  locale text not null check (locale in ('en','hi','or')),
  template_version text not null check (template_version ~ '^[a-z0-9@._-]{1,80}$'),
  attachments jsonb not null default '[]' check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 5),
  appeal_id uuid references public.voiceup_individual_appeals(id) on delete restrict,
  status text not null check (status in ('draft','approved','queued','submitted_to_provider','delivered','failed','recorded_manually','withdrawn')),
  revision integer not null default 1 check (revision > 0),
  attempts integer not null default 0 check (attempts between 0 and 5),
  provider text, provider_reference text,
  failure text check (char_length(failure) <= 500),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  origin text not null default 'server' check (origin in ('server','device')),
  device_recorded_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  approved_by uuid references auth.users(id) on delete restrict,
  approved_at timestamptz,
  sent_on date, replied_on date,
  follow_up_on date, follow_up_note text check (char_length(follow_up_note) <= 500),
  updated_at timestamptz not null default clock_timestamp(),
  check (status not in ('submitted_to_provider','delivered') or (provider is not null and provider_reference is not null)),
  check (status in ('draft','withdrawn') or origin = 'device' or (approved_by is not null and approved_at is not null))
);
create index if not exists voiceup_authority_communications_timeline_idx
  on public.voiceup_authority_communications (workspace_id, application_key, campaign_id, created_at desc, id desc);
create index if not exists voiceup_authority_communications_same_idx
  on public.voiceup_authority_communications (workspace_id, campaign_id, fingerprint, approved_at desc);

create table if not exists public.voiceup_authority_communication_events (
  id uuid primary key default gen_random_uuid(),
  communication_id uuid references public.voiceup_authority_communications(id) on delete restrict,
  application_key text not null default 'voiceup',
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  kind text not null check (kind in ('draft_saved','approved','app_opened','sent_recorded','reply_recorded','failure_recorded','retry_allowed',
    'follow_up_set','follow_up_done','withdrawn','imported','exported','queued','submitted_to_provider','delivered','failed')),
  actor_id uuid references auth.users(id) on delete restrict,
  actor_role text not null,
  request_key text not null check (char_length(request_key) between 1 and 200),
  occurred_on date,
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 8000),
  created_at timestamptz not null default clock_timestamp(),
  check (kind = 'exported' or communication_id is not null),
  check (kind in ('queued','submitted_to_provider','delivered','failed') = (actor_role = 'service')),
  unique (workspace_id, campaign_id, request_key)
);
create index if not exists voiceup_authority_communication_events_idx on public.voiceup_authority_communication_events (communication_id, created_at, id);
create index if not exists voiceup_authority_communication_events_actor_idx on public.voiceup_authority_communication_events (actor_id, created_at desc);

alter table public.voiceup_authority_communications enable row level security;
alter table public.voiceup_authority_communications force row level security;
alter table public.voiceup_authority_communication_events enable row level security;
alter table public.voiceup_authority_communication_events force row level security;
revoke all on public.voiceup_authority_communications, public.voiceup_authority_communication_events from public, anon, authenticated, service_role;

-- What was approved or happened stays as it was: no history line changes, and approved words never change.
create or replace function public.voiceup_authority_communication_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_table_name = 'voiceup_authority_communication_events' or tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'authority_communication_history_is_permanent';
  end if;
  if (new.id, new.workspace_id, new.application_key, new.campaign_id, new.created_by, new.created_at, new.origin)
     is distinct from (old.id, old.workspace_id, old.application_key, old.campaign_id, old.created_by, old.created_at, old.origin)
     or (old.status <> 'draft' and (new.subject, new.body, new.locale, new.channel, new.contact, new.authority, new.copies, new.attachments, new.template_version, new.appeal_id, new.fingerprint)
       is distinct from (old.subject, old.body, old.locale, old.channel, old.contact, old.authority, old.copies, old.attachments, old.template_version, old.appeal_id, old.fingerprint)) then
    raise exception using errcode = '42501', message = 'authority_communication_content_is_permanent';
  end if;
  return new;
end $$;
drop trigger if exists voiceup_authority_communication_guard on public.voiceup_authority_communications;
create trigger voiceup_authority_communication_guard before update or delete on public.voiceup_authority_communications
  for each row execute function public.voiceup_authority_communication_guard();
drop trigger if exists voiceup_authority_communication_guard on public.voiceup_authority_communication_events;
create trigger voiceup_authority_communication_guard before update or delete on public.voiceup_authority_communication_events
  for each row execute function public.voiceup_authority_communication_guard();

-- The one place that decides who may see and use a history. Another Business OS application adds its own rule here.
create or replace function public.voiceup_authority_communication_role(p_application text, p_workspace_id text, p_campaign_id text)
returns text language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_role text;
begin
  if p_application = 'voiceup' and auth.uid() is not null then v_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id); end if;
  if v_role is null or v_role not in ('platform_owner','workspace_admin','campaign_admin') then
    raise exception using errcode = '42501', message = 'authority_communication_denied';
  end if;
  return v_role;
end $$;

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

-- Reads the office as the workspace holds it now. Names and addresses in a record come from here, never from the browser, when an office is chosen.
create or replace function public.voiceup_authority_communication_office(p_workspace jsonb, p_id text)
returns jsonb language plpgsql stable set search_path = pg_catalog, public as $$
declare a jsonb;
begin
  select value into a from jsonb_array_elements(coalesce(p_workspace->'authorities', '[]')) where value->>'id' = p_id limit 1;
  if a is null or nullif(btrim(a->>'name'), '') is null or a->>'name' = 'New Authority' then
    raise exception using errcode = '22023', message = 'authority_communication_office_unknown';
  end if;
  return a;
end $$;
create or replace function public.voiceup_authority_communication_office_json(p jsonb)
returns jsonb language sql immutable set search_path = pg_catalog as $$
  select jsonb_strip_nulls(jsonb_build_object('name', left(btrim(p->>'name'), 300), 'department', left(coalesce(p->>'department', ''), 300), 'position', left(coalesce(p->>'position', ''), 300),
    'reviewedOn', p->'intelligence'->'review'->>'reviewedOn', 'source', left(p->'intelligence'->'details'->'email'->'evidence'->>'sourceUrl', 500)))
$$;
create or replace function public.voiceup_authority_communication_contact_state(p_office jsonb, p_channel text, p_contact text)
returns text language plpgsql stable set search_path = pg_catalog as $$
declare k text := case p_channel when 'official_email' then 'email' when 'physical_submission' then 'address' end; r jsonb := p_office->'intelligence'->'review';
begin
  if p_contact is null then return 'not_needed'; end if;
  if p_office is null or k is null or lower(btrim(coalesce(p_office->>k, ''))) <> lower(p_contact) then return 'typed'; end if;
  if lower(btrim(coalesce(r->>k, ''))) = lower(p_contact) and coalesce(r->>'reviewedOn', '') ~ '^\d{4}-\d\d-\d\d$' then
    return case when (r->>'reviewedOn')::date >= (now() at time zone 'Asia/Kolkata')::date - 180 then 'verified' else 'review_due' end;
  end if;
  return 'in_use';
end $$;

create or replace function public.voiceup_manage_authority_communication(
  p_workspace_id text, p_campaign_id text, p_action text, p_id uuid, p_expected_revision integer, p_request_id uuid,
  p_input jsonb default '{}', p_application text default 'voiceup'
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_role text := public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id);
  r public.voiceup_authority_communications%rowtype; w jsonb; c jsonb; o jsonb; v_office jsonb; v_copies jsonb := '[]'; v_files jsonb := '[]'; x text; f jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date; v_on date; v_note text := nullif(btrim(p_input->>'note'), ''); v_kind text; v_detail jsonb := '{}';
  v_subject text; v_body text; v_contact text; v_channel text; v_locale text; v_template text; v_print text; v_appeal uuid; v_words text; v_shared text; v_new boolean := false;
begin
  if p_id is null or p_request_id is null or p_action is null or jsonb_typeof(coalesce(p_input, 'null')) <> 'object' or octet_length(p_input::text) > 80000
     or p_action not in ('save_draft','approve','open_app','record_sent','record_reply','record_failure','retry','follow_up','follow_up_done','withdraw') then
    raise exception using errcode = '22023', message = 'authority_communication_invalid';
  end if;
  -- One writer at a time in a campaign: two people cannot approve the same letter at the same moment.
  perform pg_advisory_xact_lock(hashtextextended('voiceup-authority-communication:' || p_workspace_id || ':' || p_campaign_id, 0));
  select * into r from public.voiceup_authority_communications where id = p_id for update;
  if found and (r.workspace_id, r.campaign_id, r.application_key) is distinct from (p_workspace_id, p_campaign_id, p_application) then
    raise exception using errcode = '42501', message = 'authority_communication_denied';
  end if;
  if exists (select 1 from public.voiceup_authority_communication_events e where e.workspace_id = p_workspace_id and e.campaign_id = p_campaign_id and e.request_key = p_request_id::text) then
    if r.id is null or not exists (select 1 from public.voiceup_authority_communication_events e where e.communication_id = p_id and e.request_key = p_request_id::text) then
      raise exception using errcode = '22023', message = 'authority_communication_replay_mismatch';
    end if;
    return public.voiceup_authority_communication_json(r, true); -- the same click, answered again
  end if;
  if coalesce(r.revision, 0) is distinct from p_expected_revision then
    raise exception using errcode = 'PT409', message = 'authority_communication_changed';
  end if;
  if (select count(*) from public.voiceup_authority_communication_events e where e.actor_id = auth.uid() and e.created_at > clock_timestamp() - interval '1 minute') >= 20 then
    raise exception using errcode = 'PT429', message = 'authority_communication_too_fast';
  end if;
  if coalesce(char_length(v_note), 0) > 500 then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;

  if p_action in ('save_draft','approve') then
    if r.id is not null and r.status <> 'draft' then raise exception using errcode = '22023', message = 'authority_communication_not_a_draft'; end if;
    select data into strict w from public.voiceup_workspaces where id = p_workspace_id;
    select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id' = p_campaign_id;
    v_subject := btrim(p_input->>'subject'); v_body := btrim(p_input->>'body'); v_channel := p_input->>'channel'; v_locale := p_input->>'locale';
    v_contact := nullif(btrim(p_input->>'contact'), ''); v_template := coalesce(p_input->>'templateVersion', 'own-words');
    if coalesce(char_length(v_subject), 0) not between 1 and 500 or coalesce(char_length(v_body), 0) not between 1 and 12000 or coalesce(v_locale, '') not in ('en','hi','or') or v_template !~ '^[a-z0-9@._-]{1,80}$'
       or coalesce(v_channel, '') not in ('official_email','whatsapp','sms','facebook','instagram','x','telegram','government_portal','physical_submission','qr','public_link') then
      raise exception using errcode = '22023', message = 'authority_communication_invalid';
    end if;
    if nullif(p_input->>'authorityId', '') is not null then
      o := public.voiceup_authority_communication_office(w, p_input->>'authorityId');
      v_office := public.voiceup_authority_communication_office_json(o);
    else
      if coalesce(char_length(btrim(p_input->'authority'->>'name')), 0) not between 1 and 300 then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
      v_office := public.voiceup_authority_communication_office_json((p_input->'authority') - 'intelligence');
    end if;
    if v_channel = 'official_email' and (v_contact is null or v_contact !~ '^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$') then
      if p_action = 'approve' or v_contact is not null then raise exception using errcode = '22023', message = 'authority_communication_contact_invalid'; end if;
    end if;
    if v_channel = 'government_portal' and v_contact is not null and v_contact !~ '^https://[^\s/@]+(/\S*)?$' then raise exception using errcode = '22023', message = 'authority_communication_contact_invalid'; end if;
    if jsonb_typeof(coalesce(p_input->'copyIds', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input->'copyIds', '[]')) > 50
       or jsonb_typeof(coalesce(p_input->'attachmentIds', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input->'attachmentIds', '[]')) > 5 then
      raise exception using errcode = '22023', message = 'authority_communication_invalid';
    end if;
    for x in select distinct value from jsonb_array_elements_text(coalesce(p_input->'copyIds', '[]')) loop
      if x = p_input->>'authorityId' then continue; end if;
      v_copies := v_copies || jsonb_build_array(jsonb_build_object('id', x) || public.voiceup_authority_communication_office_json(public.voiceup_authority_communication_office(w, x)));
    end loop;
    for x in select distinct value from jsonb_array_elements_text(coalesce(p_input->'attachmentIds', '[]')) loop
      select value into f from jsonb_array_elements(case when jsonb_typeof(c->'campaignMedia') = 'array' then c->'campaignMedia' else '[]' end) where value->>'id' = x;
      if f is null then raise exception using errcode = '22023', message = 'authority_communication_document_unknown'; end if;
      v_files := v_files || jsonb_build_array(jsonb_build_object('id', f->>'id', 'name', f->>'name', 'size', f->'size', 'mime', f->>'mime'));
    end loop;
    if nullif(p_input->>'appealId', '') is not null then
      select a.id, a.shared_name into v_appeal, v_shared from public.voiceup_individual_appeals a join public.voiceup_account_supporter_links l on l.link_id = a.ownership_link_id
        where a.id = (p_input->>'appealId')::uuid and l.workspace_id = p_workspace_id and l.campaign_id = p_campaign_id and a.withdrawn_at is null;
      if v_appeal is null then raise exception using errcode = '42501', message = 'authority_communication_no_consent'; end if;
    end if;
    v_print := encode(sha256(convert_to(concat_ws(chr(31), v_channel, lower(coalesce(v_contact, v_office->>'name')), v_subject, v_body), 'UTF8')), 'hex');

    if p_action = 'approve' then
      -- A supporter's telephone or e-mail never goes into a letter. A supporter's name goes in only when they agreed.
      v_words := lower(v_subject || ' ' || v_body);
      if exists (select 1 from jsonb_array_elements(case when jsonb_typeof(w->'signers') = 'array' then w->'signers' else '[]' end) s
          cross join lateral (select lower(btrim(coalesce(s->>'email', ''))) mail, right(regexp_replace(coalesce(s->>'phone', ''), '\D', '', 'g'), 10) phone) k
          where (k.mail like '%_@_%' and position(k.mail in v_words) > 0 and k.mail is distinct from lower(coalesce(v_contact, '')) and position(k.mail in lower(coalesce(w->'organization', '{}')::text)) = 0)
             or (length(k.phone) = 10 and position(k.phone in regexp_replace(v_words, '[\s()+-]', '', 'g')) > 0 and position(k.phone in regexp_replace(coalesce(w->'organization', '{}')::text, '[\s()+-]', '', 'g')) = 0)) then
        raise exception using errcode = '22023', message = 'authority_communication_private_contact';
      end if;
      if p_input->'namesAgreed' is distinct from 'true'::jsonb and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(w->'signers') = 'array' then w->'signers' else '[]' end) s
          cross join lateral (select lower(regexp_replace(btrim(coalesce(s->>'name', '')), '\s+', ' ', 'g')) n) k
          where k.n like '%_ _%' and char_length(k.n) >= 5 and position(' ' || k.n || ' ' in ' ' || regexp_replace(v_words, '[\s.,;:()"'']+', ' ', 'g') || ' ') > 0
            and k.n is distinct from lower(btrim(coalesce(v_shared, ''))) and position(k.n in lower(v_office::text || v_copies::text)) = 0
            and not exists (select 1 from public.voiceup_account_supporter_links l join public.voiceup_accounts a on a.account_id = l.account_id
              where a.auth_user_id = auth.uid() and l.workspace_id = p_workspace_id and l.supporter_id = s->>'id')) then
        raise exception using errcode = '22023', message = 'authority_communication_name_needs_consent';
      end if;
      if p_input->'repeat' is distinct from 'true'::jsonb and exists (select 1 from public.voiceup_authority_communications d where d.workspace_id = p_workspace_id and d.campaign_id = p_campaign_id
          and d.application_key = p_application and d.fingerprint = v_print and d.id <> p_id and d.status not in ('draft','withdrawn') and coalesce(d.approved_at, d.device_recorded_at) > clock_timestamp() - interval '24 hours') then
        raise exception using errcode = 'PT409', message = 'authority_communication_duplicate';
      end if;
    end if;

    v_new := r.id is null;
    if v_new then
      insert into public.voiceup_authority_communications (id, application_key, workspace_id, campaign_id, authority_id, authority, copies, channel, contact, contact_state, subject, body, locale, template_version, attachments, appeal_id, status, fingerprint, created_by)
        values (p_id, p_application, p_workspace_id, p_campaign_id, nullif(p_input->>'authorityId', ''), v_office, v_copies, v_channel, v_contact, public.voiceup_authority_communication_contact_state(o, v_channel, v_contact),
          v_subject, v_body, v_locale, v_template, v_files, v_appeal, 'draft', v_print, auth.uid());
    else
      update public.voiceup_authority_communications set authority_id = nullif(p_input->>'authorityId', ''), authority = v_office, copies = v_copies, channel = v_channel, contact = v_contact,
        contact_state = public.voiceup_authority_communication_contact_state(o, v_channel, v_contact), subject = v_subject, body = v_body, locale = v_locale, template_version = v_template,
        attachments = v_files, appeal_id = v_appeal, fingerprint = v_print where id = p_id;
    end if;
    if p_action = 'approve' then
      update public.voiceup_authority_communications set status = 'approved', approved_by = auth.uid(), approved_at = clock_timestamp() where id = p_id;
      v_kind := 'approved';
      v_detail := jsonb_build_object('fingerprint', v_print, 'repeatConfirmed', p_input->'repeat' is not distinct from 'true'::jsonb, 'namesAgreed', p_input->'namesAgreed' is not distinct from 'true'::jsonb);
    else v_kind := 'draft_saved'; end if;
  else
    if r.id is null then raise exception using errcode = '42501', message = 'authority_communication_denied'; end if;
    if p_action in ('open_app','record_sent','retry') and r.appeal_id is not null and not exists (select 1 from public.voiceup_individual_appeals a where a.id = r.appeal_id and a.withdrawn_at is null) then
      raise exception using errcode = '42501', message = 'authority_communication_no_consent';
    end if;
    if p_action in ('record_sent','record_reply') then
      if coalesce(p_input->>'on', '') !~ '^\d{4}-\d\d-\d\d$' then raise exception using errcode = '22023', message = 'authority_communication_date'; end if;
      v_on := (p_input->>'on')::date;
      if v_on > v_today or v_on < date '2000-01-01' or (p_action = 'record_reply' and v_on < r.sent_on) then raise exception using errcode = '22023', message = 'authority_communication_date'; end if;
    end if;
    if (p_action = 'open_app' and r.status not in ('approved','recorded_manually')) or (p_action = 'record_sent' and r.status not in ('approved','recorded_manually')) or (p_action = 'record_reply' and r.status in ('draft','withdrawn','queued'))
       or (p_action = 'record_failure' and r.status not in ('approved','recorded_manually')) or (p_action = 'retry' and r.status <> 'failed') or (p_action = 'withdraw' and r.status not in ('draft','approved'))
       or (p_action in ('follow_up','follow_up_done') and r.status in ('draft','withdrawn')) then
      raise exception using errcode = '22023', message = 'authority_communication_step_not_possible';
    end if;
    if p_action = 'open_app' then v_kind := 'app_opened'; v_detail := jsonb_build_object('channel', r.channel);
    elsif p_action = 'record_sent' then
      update public.voiceup_authority_communications set status = 'recorded_manually', sent_on = v_on, failure = null where id = p_id; v_kind := 'sent_recorded';
    elsif p_action = 'record_reply' then
      update public.voiceup_authority_communications set replied_on = v_on where id = p_id; v_kind := 'reply_recorded';
    elsif p_action = 'record_failure' then
      if v_note is null then raise exception using errcode = '22023', message = 'authority_communication_reason_needed'; end if;
      update public.voiceup_authority_communications set status = 'failed', failure = v_note where id = p_id; v_kind := 'failure_recorded';
    elsif p_action = 'retry' then
      if r.attempts >= 5 then raise exception using errcode = '22023', message = 'authority_communication_no_more_attempts'; end if;
      if r.authority_id is not null and r.contact is not null then
        select data into strict w from public.voiceup_workspaces where id = p_workspace_id;
        o := public.voiceup_authority_communication_office(w, r.authority_id);
        if r.contact_state <> 'typed' and public.voiceup_authority_communication_contact_state(o, r.channel, r.contact) = 'typed' then
          raise exception using errcode = '22023', message = 'authority_communication_contact_changed';
        end if;
      end if;
      update public.voiceup_authority_communications set status = 'approved', attempts = attempts + 1, failure = null, provider = null, provider_reference = null where id = p_id;
      v_kind := 'retry_allowed'; v_detail := jsonb_build_object('attempt', r.attempts + 1, 'after', r.failure);
    elsif p_action = 'follow_up' then
      if coalesce(p_input->>'on', '') !~ '^\d{4}-\d\d-\d\d$' then raise exception using errcode = '22023', message = 'authority_communication_date'; end if;
      v_on := (p_input->>'on')::date;
      if v_on < v_today or v_on > v_today + 730 then raise exception using errcode = '22023', message = 'authority_communication_date'; end if;
      update public.voiceup_authority_communications set follow_up_on = v_on, follow_up_note = v_note where id = p_id; v_kind := 'follow_up_set';
    elsif p_action = 'follow_up_done' then
      if r.follow_up_on is null then raise exception using errcode = '22023', message = 'authority_communication_step_not_possible'; end if;
      v_detail := jsonb_build_object('planned', r.follow_up_on);
      update public.voiceup_authority_communications set follow_up_on = null, follow_up_note = null where id = p_id; v_kind := 'follow_up_done';
    else
      update public.voiceup_authority_communications set status = 'withdrawn', follow_up_on = null, follow_up_note = null where id = p_id; v_kind := 'withdrawn';
    end if;
  end if;

  if not v_new then update public.voiceup_authority_communications set revision = revision + 1, updated_at = clock_timestamp() where id = p_id; end if;
  insert into public.voiceup_authority_communication_events (communication_id, application_key, workspace_id, campaign_id, kind, actor_id, actor_role, request_key, occurred_on, detail)
    values (p_id, p_application, p_workspace_id, p_campaign_id, v_kind, auth.uid(), v_role, p_request_id::text, v_on, v_detail || case when v_note is null then '{}'::jsonb else jsonb_build_object('note', v_note) end);
  select * into r from public.voiceup_authority_communications where id = p_id;
  return public.voiceup_authority_communication_json(r, true);
exception when no_data_found or too_many_rows then raise exception using errcode = '42501', message = 'authority_communication_denied';
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then raise exception using errcode = '22023', message = 'authority_communication_invalid';
end $$;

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

create or replace function public.voiceup_get_authority_communication(p_workspace_id text, p_campaign_id text, p_id uuid, p_application text default 'voiceup')
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare r public.voiceup_authority_communications%rowtype;
begin
  perform public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id);
  select * into r from public.voiceup_authority_communications where id = p_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id and application_key = p_application;
  if not found then raise exception using errcode = '42501', message = 'authority_communication_denied'; end if;
  return public.voiceup_authority_communication_json(r, true) || jsonb_build_object('events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'at', e.created_at, 'on', e.occurred_on,
      'detail', e.detail - 'fingerprint', 'role', e.actor_role, 'you', e.actor_id is not distinct from auth.uid(),
      'by', (select m.email from public.voiceup_workspace_members m where m.workspace_id = e.workspace_id and m.user_id = e.actor_id limit 1)) order by e.created_at, e.id), '[]')
    from public.voiceup_authority_communication_events e where e.communication_id = p_id));
end $$;

-- Records a browser kept before this service existed. They are marked as coming from a device. Nothing in them counts as evidence of delivery.
create or replace function public.voiceup_import_authority_communications(p_workspace_id text, p_campaign_id text, p_records jsonb, p_application text default 'voiceup')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_role text := public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id); e jsonb; v_at timestamptz; v_id uuid; v_added integer := 0; v_known integer := 0; v_refused jsonb := '[]'; v_sent boolean; h public.voiceup_authority_communications%rowtype;
begin
  if jsonb_typeof(coalesce(p_records, 'null')) <> 'array' or jsonb_array_length(p_records) > 100 or octet_length(p_records::text) > 2000000 then raise exception using errcode = '22023', message = 'authority_communication_invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup-authority-communication:' || p_workspace_id || ':' || p_campaign_id, 0));
  for e in select value from jsonb_array_elements(p_records) loop
    begin
      v_id := (e->>'id')::uuid; v_at := (e->>'at')::timestamptz;
      select * into h from public.voiceup_authority_communications where id = v_id;
      if found then
        if (h.workspace_id, h.campaign_id, h.application_key) is distinct from (p_workspace_id, p_campaign_id, p_application) then v_refused := v_refused || to_jsonb(v_id::text); else v_known := v_known + 1; end if;
        continue;
      end if;
      if v_at is null or v_at > clock_timestamp() + interval '1 day' or v_at < timestamptz '2000-01-01' then raise exception using errcode = '22023', message = 'authority_communication_date'; end if;
      v_sent := e->'reportedSent' is not distinct from 'true'::jsonb;
      insert into public.voiceup_authority_communications (id, application_key, workspace_id, campaign_id, authority, channel, contact, contact_state, subject, body, locale, template_version, status, fingerprint, origin, device_recorded_at, created_by, sent_on, replied_on)
        values (v_id, p_application, p_workspace_id, p_campaign_id, jsonb_build_object('name', left(btrim(e->>'recipient'), 300), 'department', '', 'position', ''), e->>'channel',
          case when e->>'channel' = 'official_email' then left(e->>'recipient', 500) end, case when e->>'channel' = 'official_email' then 'typed' else 'not_needed' end,
          btrim(e->>'subject'), btrim(e->>'body'), coalesce(e->>'locale', 'en'), 'device-record', case when v_sent then 'recorded_manually' else 'approved' end,
          encode(sha256(convert_to(concat_ws(chr(31), e->>'channel', lower(btrim(e->>'recipient')), btrim(e->>'subject'), btrim(e->>'body')), 'UTF8')), 'hex'), 'device', v_at, auth.uid(),
          case when v_sent then (nullif(e->>'sentAt', '')::timestamptz at time zone 'Asia/Kolkata')::date end,
          case when e->'reportedReply' is not distinct from 'true'::jsonb then (nullif(e->>'replyAt', '')::timestamptz at time zone 'Asia/Kolkata')::date end);
      insert into public.voiceup_authority_communication_events (communication_id, application_key, workspace_id, campaign_id, kind, actor_id, actor_role, request_key, detail)
        values (v_id, p_application, p_workspace_id, p_campaign_id, 'imported', auth.uid(), v_role, 'import:' || v_id, jsonb_build_object('recordedOnDeviceAt', v_at, 'reportedSent', v_sent));
      v_added := v_added + 1;
    exception when others then v_refused := v_refused || to_jsonb(coalesce(left(e->>'id', 60), '')); -- this one only; the others go on
    end;
  end loop;
  return jsonb_build_object('added', v_added, 'known', v_known, 'refused', v_refused);
end $$;

-- For a delivery worker on the server, when a provider is connected and approved one day. "Delivered" needs the same provider's confirmation of the same message.
create or replace function public.voiceup_record_authority_delivery(p_id uuid, p_event_key text, p_outcome text, p_provider text, p_reference text default null, p_failure text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.voiceup_authority_communications%rowtype; w jsonb; o jsonb;
begin
  if p_outcome not in ('queued','submitted_to_provider','delivered','failed') or p_outcome is null or coalesce(char_length(p_event_key), 0) not between 1 and 150 or coalesce(char_length(btrim(p_provider)), 0) not between 1 and 80 then
    raise exception using errcode = '22023', message = 'authority_delivery_invalid';
  end if;
  select * into r from public.voiceup_authority_communications where id = p_id for update;
  if not found then raise exception using errcode = '22023', message = 'authority_delivery_invalid'; end if;
  if exists (select 1 from public.voiceup_authority_communication_events where communication_id = p_id and request_key = 'provider:' || p_provider || ':' || p_event_key) then return public.voiceup_authority_communication_json(r, false); end if;
  if p_outcome = 'queued' then
    select data into w from public.voiceup_workspaces where id = r.workspace_id;
    if r.authority_id is not null then o := public.voiceup_authority_communication_office(w, r.authority_id); end if;
    if r.status <> 'approved' or r.origin <> 'server' or r.channel not in ('official_email') or public.voiceup_authority_communication_contact_state(o, r.channel, r.contact) <> 'verified'
       or (r.appeal_id is not null and not exists (select 1 from public.voiceup_individual_appeals a where a.id = r.appeal_id and a.withdrawn_at is null))
       or exists (select 1 from public.voiceup_participant_communication_suppressions s where s.workspace_id = r.workspace_id and (s.campaign_id is null or s.campaign_id = r.campaign_id) and s.channel in ('email','all')
         and s.destination_hash = encode(sha256(convert_to(lower(btrim(r.contact)), 'UTF8')), 'hex')) then
      raise exception using errcode = '42501', message = 'authority_delivery_not_allowed';
    end if;
  elsif p_outcome = 'submitted_to_provider' then
    if r.status <> 'queued' or r.provider is distinct from p_provider or nullif(btrim(p_reference), '') is null then raise exception using errcode = '22023', message = 'authority_delivery_out_of_order'; end if;
  elsif p_outcome = 'delivered' then
    if r.status <> 'submitted_to_provider' or (r.provider, r.provider_reference) is distinct from (p_provider, p_reference) then raise exception using errcode = '22023', message = 'authority_delivery_out_of_order'; end if;
  elsif r.status not in ('queued','submitted_to_provider') or r.provider is distinct from p_provider or nullif(btrim(p_failure), '') is null then
    raise exception using errcode = '22023', message = 'authority_delivery_out_of_order';
  end if;
  update public.voiceup_authority_communications set status = p_outcome, provider = p_provider, provider_reference = coalesce(p_reference, provider_reference),
    failure = case when p_outcome = 'failed' then left(btrim(p_failure), 500) end, revision = revision + 1, updated_at = clock_timestamp() where id = p_id returning * into r;
  insert into public.voiceup_authority_communication_events (communication_id, application_key, workspace_id, campaign_id, kind, actor_role, request_key, detail)
    values (p_id, r.application_key, r.workspace_id, r.campaign_id, p_outcome, 'service', 'provider:' || p_provider || ':' || p_event_key,
      jsonb_strip_nulls(jsonb_build_object('provider', p_provider, 'reference', p_reference, 'note', left(btrim(p_failure), 500))));
  return public.voiceup_authority_communication_json(r, false);
end $$;

revoke all on function public.voiceup_authority_communication_guard(), public.voiceup_authority_communication_role(text,text,text),
  public.voiceup_authority_communication_json(public.voiceup_authority_communications,boolean), public.voiceup_authority_communication_office(jsonb,text),
  public.voiceup_authority_communication_office_json(jsonb), public.voiceup_authority_communication_contact_state(jsonb,text,text),
  public.voiceup_manage_authority_communication(text,text,text,uuid,integer,uuid,jsonb,text), public.voiceup_list_authority_communications(text,text,jsonb,text),
  public.voiceup_get_authority_communication(text,text,uuid,text), public.voiceup_import_authority_communications(text,text,jsonb,text),
  public.voiceup_record_authority_delivery(uuid,text,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.voiceup_manage_authority_communication(text,text,text,uuid,integer,uuid,jsonb,text), public.voiceup_list_authority_communications(text,text,jsonb,text),
  public.voiceup_get_authority_communication(text,text,uuid,text), public.voiceup_import_authority_communications(text,text,jsonb,text) to authenticated;
grant execute on function public.voiceup_record_authority_delivery(uuid,text,text,text,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
