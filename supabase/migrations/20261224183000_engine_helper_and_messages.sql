-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): limits and a record for help from a language model (the model itself is called by a server function and is not connected), notices that also go
-- out by email, SMS or WhatsApp for people who asked for it and confirmed their address (a queue; sending is a server function and is not connected),
-- who else is working on the same page, remarks for one another, and the order of the sections in each portal. Extends 20261224182000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.ai_setting (
  installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, tasks text[] not null check (tasks <@ array['write', 'translate', 'figures', 'search', 'picture']),
  month_minor bigint not null check (month_minor between 0 and 100000000), person_day integer not null check (person_day between 1 and 500), revision integer not null default 1, updated_by uuid not null, updated_at timestamptz not null default now()
);
create table engine.ai_run (
  run_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, task text not null, provider text not null check (char_length(provider) between 1 and 80), simulated boolean not null,
  status text not null default 'asked' check (status in ('asked', 'done', 'failed')), estimate_minor bigint not null check (estimate_minor between 0 and 100000000), cost_minor bigint check (cost_minor >= 0), problem text check (char_length(problem) <= 80), request_key text not null check (char_length(request_key) between 8 and 100), at timestamptz not null default now(), finished_at timestamptz, unique (account_id, request_key)
);
create index ai_run_idx on engine.ai_run (installation_id, at);
create table engine.message_setting (
  installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, channels text[] not null check (channels <@ array['email', 'sms', 'whatsapp']), kinds text[] not null check (kinds <@ array['orders', 'money', 'help', 'offers']), quiet_from smallint not null check (quiet_from between 0 and 23), quiet_to smallint not null check (quiet_to between 0 and 23),
  day_most smallint not null check (day_most between 1 and 50), templates jsonb not null default '[]' check (jsonb_typeof(templates) = 'array'), revision integer not null default 1, updated_by uuid not null, updated_at timestamptz not null default now()
);
create table engine.message_choice (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade, channel text not null check (channel in ('email', 'sms', 'whatsapp')), address text not null check (char_length(address) <= 254), language text not null check (language in ('en', 'hi', 'or')),
  kinds text[] not null check (kinds <@ array['orders', 'money', 'help', 'offers']), status text not null default 'waiting' check (status in ('waiting', 'confirmed')), code_hash text, code_until timestamptz, tries smallint not null default 0, at timestamptz not null default now(), confirmed_at timestamptz, primary key (installation_id, account_id, channel)
);
create table engine.message_out (
  message_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade, channel text not null, kind text not null, notice_kind text, title text, subject_id uuid, code text,
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'sent', 'delivered', 'failed', 'dropped')), tries smallint not null default 0, next_at timestamptz not null default now(), provider text, provider_ref text, problem text check (char_length(problem) <= 120), created_at timestamptz not null default now(), finished_at timestamptz
);
create index message_out_due_idx on engine.message_out (next_at) where status in ('waiting', 'sending');
create index message_out_person_idx on engine.message_out (installation_id, account_id, created_at);
create unique index message_out_ref_idx on engine.message_out (provider, provider_ref) where provider_ref is not null;
create table engine.editing_now (installation_id uuid not null references engine.marketplace(installation_id) on delete cascade, what text not null, account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade, seen_at timestamptz not null default now(), primary key (installation_id, what, account_id));
create table engine.remark (remark_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, what text not null check (what ~ '^[a-z]{3,20}(:[a-z0-9-]{1,80})?$'), body text not null check (char_length(btrim(body)) between 1 and 1000), account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, at timestamptz not null default now(), done_at timestamptz, done_by uuid);
create index remark_idx on engine.remark (installation_id, what, at);
create table engine.portal_layout (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, portal text not null check (portal in ('account', 'seller', 'provider', 'admin')), sections text[] not null check (cardinality(sections) <= 40), hidden text[] not null check (cardinality(hidden) <= 40), primary key (installation_id, portal));
do $$ declare t text; r text; begin
  foreach t in array array['ai_setting', 'ai_run', 'message_setting', 'message_choice', 'message_out', 'editing_now', 'remark', 'portal_layout'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
-- ---------------------------------------------------------------- help from a language model: who may ask, how much, and what it cost
create function engine.ai_task_for(p_installation uuid, p_task text) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and engine.actor_account(auth.uid()) is not null and case when p_task in ('search', 'picture') then true when p_task in ('write', 'translate') then engine.has_duty(p_installation, 'listings') or engine.coupon_member(p_installation) is not null else engine.has_duty(p_installation, 'reports') or engine.coupon_member(p_installation) is not null end
$$;
create function engine.ai_spent(p_installation uuid) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  -- What was asked and has not been answered yet counts at its estimate, for a quarter of an hour.
  select coalesce(sum(case status when 'asked' then estimate_minor else coalesce(cost_minor, 0) end), 0)::bigint from engine.ai_run where installation_id = p_installation and at >= date_trunc('month', now()) and (status <> 'asked' or at > now() - interval '15 minutes')
$$;
create function public.voiceup_engine_market_ai(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare s engine.ai_setting;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into s from engine.ai_setting where installation_id = p_installation_id;
  return jsonb_build_object('tasks', coalesce((select jsonb_agg(x order by x) from unnest(s.tasks) x where engine.ai_task_for(p_installation_id, x)), '[]'), 'personDay', s.person_day, 'mine', (select count(*) from engine.ai_run where installation_id = p_installation_id and account_id = engine.actor_account(auth.uid()) and at > now() - interval '1 day'),
    'setting', case when engine.is_operator(p_installation_id) then jsonb_build_object('tasks', coalesce(to_jsonb(s.tasks), '[]'), 'monthMinor', coalesce(s.month_minor, 0), 'personDay', coalesce(s.person_day, 20), 'revision', s.revision, 'spentMinor', engine.ai_spent(p_installation_id),
      'uses', coalesce((select jsonb_agg(jsonb_build_object('task', task, 'n', n, 'failed', failed, 'costMinor', cost, 'practice', practice) order by task) from (select task, count(*) n, count(*) filter (where status = 'failed') failed, coalesce(sum(cost_minor), 0) cost, count(*) filter (where simulated) practice from engine.ai_run where installation_id = p_installation_id and at >= date_trunc('month', now()) group by task) x), '[]')) end);
end $$;
create function public.voiceup_engine_market_save_ai(p_installation_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.ai_setting; v text[];
begin
  perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['tasks', 'monthMinor', 'personDay']); perform pg_advisory_xact_lock(hashtextextended('ai:' || p_installation_id, 0));
  select * into s from engine.ai_setting where installation_id = p_installation_id; if s.revision is distinct from p_expected_revision then perform engine.fail('409', 'ai_revision_conflict', coalesce(s.revision::text, '')); end if;
  begin
    select coalesce(array_agg(distinct x), '{}') into v from jsonb_array_elements_text(p_input -> 'tasks') x;
    insert into engine.ai_setting (installation_id, tasks, month_minor, person_day, updated_by) values (p_installation_id, v, (p_input ->> 'monthMinor')::bigint, (p_input ->> 'personDay')::integer, auth.uid())
      on conflict (installation_id) do update set tasks = excluded.tasks, month_minor = excluded.month_minor, person_day = excluded.person_day, updated_by = excluded.updated_by, updated_at = now(), revision = engine.ai_setting.revision + 1 returning * into s;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then perform engine.fail('400', 'invalid_ai_setting'); end;
  perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'ai_changed', p_input); return jsonb_build_object('revision', s.revision);
end $$;
/* Asked by the server function in the person's name before anything is sent; its estimate covers every try that could be charged. */
create function public.voiceup_engine_market_ai_begin(p_installation_id uuid, p_task text, p_provider text, p_simulated boolean, p_estimate_minor bigint, p_request_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.ai_setting; v uuid := engine.actor_account(auth.uid()); r uuid;
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:' || p_installation_id, 0)); select * into s from engine.ai_setting where installation_id = p_installation_id;
  if s.revision is null or not p_task = any(s.tasks) then perform engine.fail('422', 'ai_off'); end if;
  if not engine.ai_task_for(p_installation_id, p_task) then perform engine.fail('403', 'ai_not_for_you'); end if;
  if exists (select 1 from engine.ai_run where account_id = v and request_key = p_request_key) then perform engine.fail('409', 'already_asked'); end if;
  if (select count(*) from engine.ai_run where installation_id = p_installation_id and account_id = v and at > now() - interval '1 day') >= s.person_day then perform engine.fail('429', 'ai_day_used'); end if;
  if coalesce(p_estimate_minor, -1) > 0 and engine.ai_spent(p_installation_id) + p_estimate_minor > s.month_minor then perform engine.fail('422', 'ai_month_used'); end if;
  begin insert into engine.ai_run (installation_id, account_id, task, provider, simulated, estimate_minor, request_key) values (p_installation_id, v, p_task, p_provider, p_simulated, p_estimate_minor, p_request_key) returning run_id into r;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_ai_request'); end; return jsonb_build_object('runId', r);
end $$;
create function public.voiceup_engine_ai_end(p_run_id uuid, p_done boolean, p_cost_minor bigint, p_problem text) returns boolean language sql security definer set search_path = pg_catalog, engine as $$
  with x as (update engine.ai_run set status = case when p_done then 'done' else 'failed' end, cost_minor = greatest(coalesce(p_cost_minor, 0), 0), problem = left(p_problem, 80), finished_at = now() where run_id = p_run_id and status = 'asked' returning 1) select exists (select 1 from x)
$$;
-- ---------------------------------------------------------------- notices that also leave VoiceUp
create function engine.message_kind(p_notice text) returns text language sql immutable set search_path = pg_catalog as $$
  select case when p_notice ~ '^(order_|parcel_|booking_|quotation|counter|return_|exchange|rental_|digital_|repeat_|drop_|pack_|now_|slot_)' then 'orders' when p_notice ~ '^(bill_|invoice|payment|refund|member_|points_|gift_)' then 'money' when p_notice ~ '^(help_|question_|message_|enquiry_|staff_answer|dispute)' then 'help' when p_notice ~ '^offer' then 'offers' end
$$;
/* The next moment outside the marketplace's quiet hours, by Indian time. */
create function engine.after_quiet(p_at timestamptz, p_from smallint, p_to smallint) returns timestamptz language sql immutable set search_path = pg_catalog as $$
  select case when p_from = p_to or not (case when p_from < p_to then h >= p_from and h < p_to else h >= p_from or h < p_to end) then p_at
    else ((l::date + make_interval(hours => p_to::integer) + case when h >= p_to then interval '1 day' else interval '0' end) at time zone 'Asia/Kolkata') end from (select l, extract(hour from l)::integer h from (select p_at at time zone 'Asia/Kolkata' l) a) b
$$;
create function engine.message_queue() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare k text := engine.message_kind(new.kind);
begin
  if k is not null then
    insert into engine.message_out (installation_id, account_id, channel, kind, notice_kind, title, subject_id, next_at)
    select new.installation_id, new.account_id, c.channel, k, new.kind, new.title, new.subject_id, engine.after_quiet(now(), s.quiet_from, s.quiet_to) from engine.message_choice c join engine.message_setting s using (installation_id)
    where c.installation_id = new.installation_id and c.account_id = new.account_id and c.status = 'confirmed' and c.channel = any(s.channels) and k = any(s.kinds) and k = any(c.kinds)
      and (select count(*) from engine.message_out o where o.installation_id = c.installation_id and o.account_id = c.account_id and o.channel = c.channel and o.kind <> 'code' and o.created_at > now() - interval '1 day') < s.day_most;
  end if; return null;
end $$;
create trigger notice_message after insert on engine.notice for each row execute function engine.message_queue();
create function engine.masked(p_address text) returns text language sql immutable set search_path = pg_catalog as $$ select case when p_address like '%@%' then left(p_address, 1) || '…@' || split_part(p_address, '@', 2) else '…' || right(p_address, 4) end $$;
create function public.voiceup_engine_market_messages(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare s engine.message_setting;
begin
  perform engine.require_operator(p_installation_id); select * into s from engine.message_setting where installation_id = p_installation_id;
  return jsonb_build_object('channels', coalesce(to_jsonb(s.channels), '[]'), 'kinds', coalesce(to_jsonb(s.kinds), '["orders", "money", "help"]'), 'quietFrom', coalesce(s.quiet_from, 21), 'quietTo', coalesce(s.quiet_to, 8), 'dayMost', coalesce(s.day_most, 6), 'templates', coalesce(s.templates, '[]'), 'revision', s.revision,
    'people', coalesce((select jsonb_object_agg(channel, n) from (select channel, count(*) n from engine.message_choice where installation_id = p_installation_id and status = 'confirmed' group by channel) x), '{}'),
    'counts', coalesce((select jsonb_agg(jsonb_build_object('channel', channel, 'status', status, 'n', n) order by channel, status) from (select channel, status, count(*) n from engine.message_out where installation_id = p_installation_id and created_at > now() - interval '30 days' group by 1, 2) x), '[]'),
    'last', coalesce((select jsonb_agg(jsonb_build_object('at', o.created_at, 'channel', o.channel, 'kind', o.kind, 'noticeKind', o.notice_kind, 'to', engine.masked(c.address), 'status', o.status, 'problem', o.problem) order by o.created_at desc) from (select * from engine.message_out where installation_id = p_installation_id order by created_at desc limit 40) o left join engine.message_choice c using (installation_id, account_id, channel)), '[]'));
end $$;
create function public.voiceup_engine_market_save_messages(p_installation_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.message_setting; ch text[]; ki text[]; x jsonb;
begin
  perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['channels', 'kinds', 'quietFrom', 'quietTo', 'dayMost', 'templates']); perform pg_advisory_xact_lock(hashtextextended('messages:' || p_installation_id, 0));
  select * into s from engine.message_setting where installation_id = p_installation_id; if s.revision is distinct from p_expected_revision then perform engine.fail('409', 'messages_revision_conflict', coalesce(s.revision::text, '')); end if;
  begin
    select coalesce(array_agg(distinct e), '{}') into ch from jsonb_array_elements_text(p_input -> 'channels') e; select coalesce(array_agg(distinct e), '{}') into ki from jsonb_array_elements_text(p_input -> 'kinds') e;
    -- SMS and WhatsApp may only use texts that the network has approved; here are their names, one for each language.
    if jsonb_typeof(coalesce(p_input -> 'templates', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input -> 'templates', '[]')) > 12 then perform engine.fail('400', 'invalid_messages'); end if;
    for x in select * from jsonb_array_elements(coalesce(p_input -> 'templates', '[]')) loop perform engine.only_keys(x, array['channel', 'use', 'language', 'ref']);
      if coalesce(x ->> 'channel', '') not in ('sms', 'whatsapp') or coalesce(x ->> 'use', '') not in ('notice', 'code') or coalesce(x ->> 'language', '') not in ('en', 'hi', 'or') or coalesce(x ->> 'ref', '') !~ '^[A-Za-z0-9_-]{3,100}$' then perform engine.fail('400', 'invalid_template'); end if; end loop;
    insert into engine.message_setting (installation_id, channels, kinds, quiet_from, quiet_to, day_most, templates, updated_by) values (p_installation_id, ch, ki, (p_input ->> 'quietFrom')::smallint, (p_input ->> 'quietTo')::smallint, (p_input ->> 'dayMost')::smallint, coalesce(p_input -> 'templates', '[]'), auth.uid())
      on conflict (installation_id) do update set channels = excluded.channels, kinds = excluded.kinds, quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, day_most = excluded.day_most, templates = excluded.templates, updated_by = excluded.updated_by, updated_at = now(), revision = engine.message_setting.revision + 1 returning * into s;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then perform engine.fail('400', 'invalid_messages'); end;
  perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'messages_changed', p_input); return jsonb_build_object('revision', s.revision);
end $$;
create function public.voiceup_engine_market_message_choices(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid());
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_build_object('channels', to_jsonb(s.channels), 'kinds', to_jsonb(s.kinds)) from engine.message_setting s where s.installation_id = p_installation_id), '{"channels": [], "kinds": []}')
    || jsonb_build_object('mine', coalesce((select jsonb_agg(jsonb_build_object('channel', channel, 'address', address, 'language', language, 'kinds', to_jsonb(kinds), 'status', status) order by channel) from engine.message_choice where installation_id = p_installation_id and account_id = v), '[]'));
end $$;
create function public.voiceup_engine_market_message_choose(p_installation_id uuid, p_channel text, p_address text, p_language text, p_kinds text[]) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid()); s engine.message_setting; c engine.message_choice; a text := lower(btrim(coalesce(p_address, ''))); v_code text;
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if; select * into s from engine.message_setting where installation_id = p_installation_id;
  if s.revision is null or not coalesce(p_channel, '') = any(s.channels) then perform engine.fail('422', 'channel_off'); end if;
  if p_channel = 'email' then if a !~ '^[^\s@<>"'',;]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$' then perform engine.fail('400', 'invalid_address'); end if;
  else a := regexp_replace(a, '[\s()-]', '', 'g'); a := case when a ~ '^[6-9][0-9]{9}$' then '+91' || a when a ~ '^0[6-9][0-9]{9}$' then '+91' || substr(a, 2) else a end; if a !~ '^\+[1-9][0-9]{7,14}$' then perform engine.fail('400', 'invalid_address'); end if; end if;
  if coalesce(p_language, '') not in ('en', 'hi', 'or') or p_kinds is null or not p_kinds <@ s.kinds then perform engine.fail('400', 'invalid_choice'); end if;
  perform pg_advisory_xact_lock(hashtextextended('message:' || a, 0)); select * into c from engine.message_choice where installation_id = p_installation_id and account_id = v and channel = p_channel for update;
  if c.address = a and c.status = 'confirmed' then update engine.message_choice set kinds = p_kinds, language = p_language where installation_id = p_installation_id and account_id = v and channel = p_channel; return jsonb_build_object('status', 'confirmed'); end if;
  -- Nobody can use this to flood somebody: few codes for one person, and few for one address, whoever asks.
  if (select count(*) from engine.message_out where account_id = v and kind = 'code' and created_at > now() - interval '1 hour') >= 4 or (select count(*) from engine.message_out where kind = 'code' and title = encode(sha256(convert_to(a, 'UTF8')), 'hex') and created_at > now() - interval '1 day') >= 5 then perform engine.fail('429', 'too_many_codes'); end if;
  v_code := lpad(((('x' || encode(substr(uuid_send(gen_random_uuid()), 1, 4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into engine.message_choice (installation_id, account_id, channel, address, language, kinds, code_hash, code_until) values (p_installation_id, v, p_channel, a, p_language, p_kinds, encode(sha256(convert_to(v || v_code, 'UTF8')), 'hex'), now() + interval '30 minutes')
    on conflict (installation_id, account_id, channel) do update set address = excluded.address, language = excluded.language, kinds = excluded.kinds, status = 'waiting', code_hash = excluded.code_hash, code_until = excluded.code_until, tries = 0, at = now(), confirmed_at = null;
  update engine.message_out set status = 'dropped', code = null, finished_at = now() where installation_id = p_installation_id and account_id = v and channel = p_channel and status in ('waiting', 'sending');
  insert into engine.message_out (installation_id, account_id, channel, kind, title, code) values (p_installation_id, v, p_channel, 'code', encode(sha256(convert_to(a, 'UTF8')), 'hex'), v_code); return jsonb_build_object('status', 'waiting');
end $$;
create function public.voiceup_engine_market_message_confirm(p_installation_id uuid, p_channel text, p_code text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid()); c engine.message_choice;
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into c from engine.message_choice where installation_id = p_installation_id and account_id = v and channel = p_channel for update; if c.status is null then perform engine.fail('404', 'choice_not_found'); end if; if c.status = 'confirmed' then return jsonb_build_object('status', 'confirmed'); end if;
  if c.code_until < now() or c.tries >= 5 then return jsonb_build_object('status', 'ended'); end if;
  if encode(sha256(convert_to(v || btrim(coalesce(p_code, '')), 'UTF8')), 'hex') <> c.code_hash then update engine.message_choice set tries = tries + 1 where installation_id = p_installation_id and account_id = v and channel = p_channel; return jsonb_build_object('status', 'wrong', 'left', 4 - c.tries); end if;
  update engine.message_choice set status = 'confirmed', confirmed_at = now(), code_hash = null, code_until = null where installation_id = p_installation_id and account_id = v and channel = p_channel; return jsonb_build_object('status', 'confirmed');
end $$;
create function public.voiceup_engine_market_message_stop(p_installation_id uuid, p_channel text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid());
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if; delete from engine.message_choice where installation_id = p_installation_id and account_id = v and channel = p_channel;
  update engine.message_out set status = 'dropped', code = null, finished_at = now() where installation_id = p_installation_id and account_id = v and channel = p_channel and status in ('waiting', 'sending'); return jsonb_build_object('stopped', true);
end $$;
create function public.voiceup_engine_message_work(p_limit integer default 20) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r jsonb;
begin
  -- Somebody who stopped, or a channel that was switched off, gets nothing that was still waiting.
  update engine.message_out o set status = 'dropped', code = null, finished_at = now(), problem = 'not_wanted' where o.status in ('waiting', 'sending') and o.next_at <= now() and not exists (select 1 from engine.message_choice c join engine.message_setting s using (installation_id) where c.installation_id = o.installation_id and c.account_id = o.account_id and c.channel = o.channel and c.channel = any(s.channels) and (o.kind = 'code' or c.status = 'confirmed'));
  with due as (select message_id from engine.message_out where status in ('waiting', 'sending') and next_at <= now() order by kind <> 'code', next_at limit least(greatest(p_limit, 1), 100) for update skip locked),
    x as (update engine.message_out o set status = 'sending', tries = tries + 1, next_at = now() + interval '10 minutes' from due where o.message_id = due.message_id returning o.*)
  select jsonb_agg(jsonb_build_object('messageId', x.message_id, 'channel', x.channel, 'address', c.address, 'language', c.language, 'kind', x.kind, 'noticeKind', x.notice_kind, 'title', case when x.kind <> 'code' then x.title end, 'code', x.code, 'marketplace', g.name, 'slug', i.slug,
    'template', (select e ->> 'ref' from jsonb_array_elements(s.templates) e where e ->> 'channel' = x.channel and e ->> 'use' = case when x.kind = 'code' then 'code' else 'notice' end and e ->> 'language' = c.language)) order by x.kind <> 'code', x.created_at) into r
  from x join engine.message_choice c using (installation_id, account_id, channel) join engine.message_setting s using (installation_id) join engine.installation i using (installation_id) join engine.marketplace g using (installation_id); return coalesce(r, '[]');
end $$;
create function public.voiceup_engine_message_done(p_message_id uuid, p_result text, p_provider text, p_ref text, p_problem text) returns text language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.message_out; v text;
begin
  if coalesce(p_result, '') not in ('sent', 'retry', 'refused') then perform engine.fail('400', 'invalid_result'); end if;
  select * into o from engine.message_out where message_id = p_message_id for update; if o.status is distinct from 'sending' then return coalesce(o.status, 'unknown'); end if;
  v := case when p_result = 'sent' then 'sent' when p_result = 'refused' or o.tries >= 5 or (o.kind = 'code' and o.created_at < now() - interval '25 minutes') then 'failed' else 'waiting' end;
  update engine.message_out set status = v, provider = left(p_provider, 40), provider_ref = case when v = 'sent' then left(p_ref, 200) end, problem = left(p_problem, 120), code = case when v = 'waiting' then code end, next_at = case when v = 'waiting' then now() + make_interval(mins => (array[1, 5, 30, 120])[least(o.tries, 4)::integer]) else next_at end, finished_at = case when v <> 'waiting' then now() end where message_id = p_message_id; return v;
exception when unique_violation then update engine.message_out set status = 'sent', code = null, finished_at = now(), problem = 'repeated_reference' where message_id = p_message_id; return 'sent';
end $$;
create function public.voiceup_engine_message_report(p_provider text, p_ref text, p_delivered boolean, p_problem text) returns boolean language sql security definer set search_path = pg_catalog, engine as $$
  with x as (update engine.message_out set status = case when p_delivered then 'delivered' else 'failed' end, problem = left(p_problem, 120), finished_at = now() where provider = p_provider and provider_ref = p_ref and status in ('sent') returning 1) select exists (select 1 from x)
$$;
-- ---------------------------------------------------------------- working on the same thing
create function public.voiceup_engine_market_here(p_installation_id uuid, p_what text, p_leave boolean default false) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid());
begin
  perform engine.require_operator(p_installation_id); if coalesce(p_what, '') !~ '^[a-z]{3,20}(:[a-z0-9-]{1,80})?$' then perform engine.fail('400', 'invalid_place'); end if;
  if p_leave then delete from engine.editing_now where installation_id = p_installation_id and what = p_what and account_id = v; return '[]'; end if;
  delete from engine.editing_now where installation_id = p_installation_id and seen_at < now() - interval '1 day';
  insert into engine.editing_now values (p_installation_id, p_what, v) on conflict (installation_id, what, account_id) do update set seen_at = now();
  return coalesce((select jsonb_agg(split_part(u.email, '@', 1) order by e.seen_at desc) from engine.editing_now e join public.voiceup_accounts a using (account_id) join auth.users u on u.id = a.auth_user_id where e.installation_id = p_installation_id and e.what = p_what and e.account_id <> v and e.seen_at > now() - interval '45 seconds'), '[]');
end $$;
create function public.voiceup_engine_market_remarks(p_installation_id uuid, p_what text, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid()); r uuid;
begin
  perform engine.require_operator(p_installation_id);
  if p_input is not null then perform engine.only_keys(p_input, array['body', 'done']);
    if p_input ? 'done' then begin update engine.remark set done_at = now(), done_by = auth.uid() where installation_id = p_installation_id and what = p_what and remark_id = (p_input ->> 'done')::uuid and done_at is null returning remark_id into r; exception when invalid_text_representation then null; end; if r is null then perform engine.fail('404', 'remark_not_found'); end if;
    else begin insert into engine.remark (installation_id, what, body, account_id) values (p_installation_id, p_what, btrim(p_input ->> 'body'), v); exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_remark'); end; end if;
    perform engine.log_trade(p_installation_id, 'profile', p_installation_id, case when r is null then 'remark_added' else 'remark_done' end, jsonb_build_object('what', p_what)); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('remarkId', m.remark_id, 'body', m.body, 'by', split_part(u.email, '@', 1), 'mine', m.account_id = v, 'at', m.at) order by m.at) from engine.remark m join public.voiceup_accounts a using (account_id) join auth.users u on u.id = a.auth_user_id where m.installation_id = p_installation_id and m.what = p_what and m.done_at is null), '[]');
end $$;
-- ---------------------------------------------------------------- the order of the sections in a portal
create function public.voiceup_engine_market_layout(p_installation_id uuid, p_portal text, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s text[]; h text[];
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_input is not null then
    perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['sections', 'hidden']);
    begin
      select coalesce(array_agg(x order by n), '{}') into s from jsonb_array_elements_text(p_input -> 'sections') with ordinality q(x, n); select coalesce(array_agg(distinct x), '{}') into h from jsonb_array_elements_text(p_input -> 'hidden') x;
      if exists (select 1 from unnest(s || h) x where x !~ '^[a-z]{2,20}$') or (select count(distinct x) from unnest(s) x) <> cardinality(s) then perform engine.fail('400', 'invalid_layout'); end if;
      -- What somebody needs for their orders, their records and their rights cannot be hidden.
      if h && array['work', 'orders', 'data', 'privacy', 'help', 'policies', 'pages'] then perform engine.fail('422', 'section_needed'); end if;
      if s = '{}' and h = '{}' then delete from engine.portal_layout where installation_id = p_installation_id and portal = p_portal; else insert into engine.portal_layout values (p_installation_id, p_portal, s, h) on conflict (installation_id, portal) do update set sections = excluded.sections, hidden = excluded.hidden; end if;
    exception when check_violation or not_null_violation or invalid_parameter_value then perform engine.fail('400', 'invalid_layout'); end;
    perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'layout_changed', p_input || jsonb_build_object('portal', p_portal));
  end if;
  return coalesce((select jsonb_build_object('sections', to_jsonb(l.sections), 'hidden', to_jsonb(l.hidden)) from engine.portal_layout l where l.installation_id = p_installation_id and l.portal = p_portal), '{"sections": [], "hidden": []}');
end $$;
-- ---------------------------------------------------------------- records leave with an export, a design brings its layout
create function engine.message_tidy() returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare a integer; b integer;
begin
  delete from engine.message_out where finished_at < now() - interval '90 days'; get diagnostics a = row_count; update engine.ai_run set status = 'failed', problem = 'no_answer', cost_minor = estimate_minor, finished_at = now() where status = 'asked' and at < now() - interval '15 minutes'; get diagnostics b = row_count; return jsonb_build_object('removed', a, 'closed', b);
end $$;
create or replace function public.voiceup_engine_run_due() returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare w text; r jsonb; v_out jsonb := '{}'; v_problem text; v_start timestamptz;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('engine.run_due', 0)) then return jsonb_build_object('busy', true); end if;
  foreach w in array array['workflow', 'stock', 'selling', 'trust', 'rewards', 'billing', 'watches', 'messages', 'retention'] loop
    v_start := clock_timestamp(); r := null; v_problem := null;
    -- One kind of work that fails is written down and does not stop the others.
    begin
      r := case w when 'workflow' then public.voiceup_engine_workflow_tick() when 'stock' then public.voiceup_engine_stock_tick() when 'selling' then public.voiceup_engine_selling_tick() when 'trust' then public.voiceup_engine_trust_tick() when 'rewards' then public.voiceup_engine_rewards_tick() when 'billing' then public.voiceup_engine_billing_tick() when 'watches' then engine.watch_tick(200) when 'messages' then engine.message_tidy() else public.voiceup_engine_retention_tick() end;
    exception when others then v_problem := left(sqlstate || ' ' || sqlerrm, 300); end;
    insert into engine.work_beat values (w, now(), case when v_problem is null then now() end, extract(milliseconds from clock_timestamp() - v_start)::integer + (extract(epoch from date_trunc('minute', clock_timestamp() - v_start)) * 1000)::integer, r, v_problem, case when v_problem is null then 0 else 1 end)
      on conflict (work) do update set at = excluded.at, good_at = coalesce(excluded.good_at, engine.work_beat.good_at), ms = excluded.ms, result = excluded.result, problem = excluded.problem, failed_in_a_row = case when excluded.problem is null then 0 else engine.work_beat.failed_in_a_row + 1 end;
    v_out := v_out || jsonb_build_object(w, coalesce(r, jsonb_build_object('failed', true)));
  end loop; return v_out;
end $$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports', 'customerNotes', 'makerClaims', 'messageSetting', 'messagesSent', 'helperUses', 'remarks', 'layout'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges', 'myCustomerNotes'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests', 'messageChoices'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
    when 'messageSetting' then 'select ''messages'', engine.camel(to_jsonb(m) - ''updated_by'') from engine.message_setting m where m.installation_id = $1'
    when 'messagesSent' then 'select o.message_id::text, jsonb_build_object(''channel'', o.channel, ''kind'', o.kind, ''notice'', o.notice_kind, ''status'', o.status, ''at'', o.created_at, ''buyer'', engine.export_label($5, o.account_id)) from engine.message_out o where o.installation_id = $1 and o.kind <> ''code'''
    when 'helperUses' then 'select r.run_id::text, engine.camel(to_jsonb(r) - ''account_id'' - ''request_key'') from engine.ai_run r where r.installation_id = $1'
    when 'remarks' then 'select r.remark_id::text, engine.camel(to_jsonb(r) - ''account_id'' - ''done_by'') from engine.remark r where r.installation_id = $1'
    when 'layout' then 'select l.portal, engine.camel(to_jsonb(l)) from engine.portal_layout l where l.installation_id = $1'
    when 'messageChoices' then 'select c.channel, engine.camel(to_jsonb(c) - ''account_id'' - ''code_hash'' - ''code_until'' - ''tries'') from engine.message_choice c where c.installation_id = $1 and c.account_id = $2'
    when 'customerNotes' then 'select s.account_id::text, jsonb_build_object(''buyer'', s.account_id, ''note'', s.note, ''marks'', s.marks, ''at'', s.updated_at) from engine.customer_note s where s.installation_id = $1 and s.member is null'
    when 'myCustomerNotes' then 'select l.account_id::text, jsonb_build_object(''note'', l.note, ''marks'', l.marks, ''at'', l.updated_at) from (select *, member membership_id from engine.customer_note where member is not null) l where l.installation_id = $1' || s.mine
    when 'makerClaims' then 'select c.manufacturer_id::text || c.membership_id, engine.camel(to_jsonb(c)) from engine.maker_claim c join engine.manufacturer m using (manufacturer_id) where m.installation_id = $1'
    when 'look' then 'select ''look'', m.branding from engine.marketplace m where m.installation_id = $1 and m.branding <> ''{}'''
    when 'helpTopics' then 'select ''help'', engine.camel(to_jsonb(h)) from engine.help_setting h where h.installation_id = $1'
    when 'rewardSetting' then 'select ''rewards'', engine.camel(to_jsonb(r)) from engine.reward_setting r where r.installation_id = $1'
    when 'rewardLevels' then 'select l.level_id::text, engine.camel(to_jsonb(l)) from engine.reward_level l where l.installation_id = $1'
    when 'gifts' then 'select g.gift_id::text, engine.camel(to_jsonb(g)) from engine.gift g where g.installation_id = $1'
    when 'visits' then 'select v.kind || v.day || v.subject, engine.camel(to_jsonb(v)) from engine.visit_count v where v.installation_id = $1'
    when 'savedReports' then 'select r.report_id::text, engine.camel(to_jsonb(r) - ''account_id'') from engine.saved_report r where r.installation_id = $1'
    when 'visitPacks' then 'select p.pack_id::text, engine.camel(to_jsonb(p)) || jsonb_build_object(''sold'', (select count(*) from engine.owned_pack o where o.pack_id = p.pack_id)) from engine.visit_pack p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'exchanges' then 'select e.return_id::text, engine.camel(to_jsonb(e)) from engine.exchange e join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'myVisitPacks' then 'select o.owned_id::text, engine.camel(to_jsonb(o) - ''account_id'' - ''creation_key'') || jsonb_build_object(''name'', p.name) from engine.owned_pack o join engine.visit_pack p using (pack_id) join engine.listing l using (listing_id) where l.installation_id = $1 and o.account_id = $2'
    when 'urgentRequests' then 'select q.request_id::text, engine.camel(to_jsonb(q) - ''account_id'') from engine.now_request q where q.installation_id = $1 and q.account_id = $2'
    when 'trustNeeds' then 'select n.need_id::text, engine.camel(to_jsonb(n)) from engine.trust_need n where n.installation_id = $1'
    when 'sellerPapers' then 'select x.paper_id::text, engine.camel(to_jsonb(x) - ''content'' - ''decided_by'') || jsonb_build_object(''need'', n.name' || case p_scope when 'seller' then ', ''content'', encode(x.content, ''base64'')' else '' end || ') from engine.trust_paper x join engine.trust_need n using (need_id) join engine.participant_profile l using (membership_id) where n.installation_id = $1' || s.mine
    when 'enquiries' then 'select e.enquiry_id::text, jsonb_build_object(''title'', l.title, ''messages'', (select jsonb_agg(jsonb_build_object(''seller'', m.by_seller, ''body'', m.body, ''at'', m.at) order by m.message_id) from engine.enquiry_message m where m.enquiry_id = e.enquiry_id)) from engine.enquiry e join engine.listing l using (listing_id) where e.installation_id = $1' || case p_scope when 'buyer' then ' and e.account_id = $2' else s.mine end
    when 'supplies' then 'select f.listing_id::text, engine.camel(to_jsonb(f)) || jsonb_build_object(''resellers'', (select count(*) from engine.resale r where r.source_listing_id = f.listing_id and r.status = ''active'')) from engine.supply_offer f join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'dropOrders' then 'select d.order_id::text, engine.camel(to_jsonb(d)) from engine.drop_order d join engine.trade_order l using (order_id) where l.installation_id = $1' || s.mine
    when 'rewards' then 'select r.installation_id::text, engine.camel(to_jsonb(r)) || jsonb_build_object(''levels'', (select jsonb_agg(engine.camel(to_jsonb(l)) order by l.points) from engine.reward_level l where l.installation_id = $1), ''gifts'', (select jsonb_agg(engine.camel(to_jsonb(g)) order by g.name) from engine.gift g where g.installation_id = $1)) from engine.reward_setting r where r.installation_id = $1'
    when 'points' then 'select lpad(e.entry_id::text, 20, ''0''), engine.camel(to_jsonb(e) - ''account_id'' - ''source_key'')' || case p_scope when 'buyer' then '' else ' || jsonb_build_object(''buyer'', engine.export_label($5, e.account_id))' end || ' from engine.point_entry e where e.installation_id = $1' || case p_scope when 'buyer' then ' and e.account_id = $2' else '' end
    when 'choices' then 'select lpad(h.entry_id::text, 20, ''0''), jsonb_build_object(''offers'', h.offers, ''personal'', h.personal, ''at'', h.at) from engine.person_choice_history h where h.installation_id = $1 and h.account_id = $2'
    when 'seen' then 'select i.listing_id::text, jsonb_build_object(''title'', l.title, ''times'', i.times, ''at'', i.at) from engine.seen_item i join engine.listing l using (listing_id) where l.installation_id = $1 and i.account_id = $2'
    when 'partners' then 'select p.partner_id::text, engine.camel(to_jsonb(p) - ''account_id'') || jsonb_build_object(''money'', engine.partner_money(p.partner_id)) from engine.partner p where p.installation_id = $1'
    when 'bundles' then 'select b.bundle_id::text, engine.camel(to_jsonb(b)) || jsonb_build_object(''items'', (select jsonb_agg(engine.camel(to_jsonb(i) - ''bundle_id'')) from engine.bundle_item i where i.bundle_id = b.bundle_id)) from engine.bundle b where b.installation_id = $1' || replace(s.mine, 'l.membership_id', 'b.membership_id')
    when 'promotions' then 'select p.promotion_id::text, engine.camel(to_jsonb(p)) from engine.promotion p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'placePrices' then 'select p.price_id::text, engine.camel(to_jsonb(p)) from engine.place_price p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'sales' then 'select p.listing_id::text, engine.camel(to_jsonb(p)) from engine.sale p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'placeRules' then 'select r.rule_id::text, engine.camel(to_jsonb(r) - ''changed_by'') from engine.place_rule r where r.installation_id = $1'
    when 'buyerGroups' then 'select g.group_id::text, engine.camel(to_jsonb(g)) || jsonb_build_object(''members'', (select count(*) from engine.buyer_group_member m where m.group_id = g.group_id and m.status = ''in'')) from engine.buyer_group g where g.installation_id = $1'
    when 'staff' then 'select s.staff_id::text, jsonb_build_object(''role'', r.name, ''duties'', r.duties, ''territory'', s.territory, ''status'', s.status) from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = $1'
    when 'listingFiles' then 'select m.media_id::text, engine.camel(to_jsonb(m) - ''content'' - ''small'' - ''decided_by'') || jsonb_build_object(''content'', encode(m.content, ''base64'')) from engine.listing_media m join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'listingWords' then 'select w.listing_id::text, jsonb_build_object(''listingId'', w.listing_id, ''live'', w.live, ''waiting'', w.waiting) from engine.listing_words w join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine end from s
$$;
create or replace function public.voiceup_engine_market_restore(p_installation_id uuid, p_sections jsonb, p_trial boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_kinds text[] := array['pageImages', 'look', 'collections', 'records', 'pages', 'forms', 'manufacturers', 'products', 'synonyms', 'workflows', 'memberPlans', 'plans', 'coupons', 'policies', 'helpTopics', 'trustNeeds', 'rewardSetting', 'rewardLevels', 'gifts', 'supplySetting', 'layout']; k text; x jsonb; v_old text; v_new text; v_rows jsonb := '[]'; v_wait jsonb; v_next jsonb; v_code text; v_detail text; v_pass integer; v_moved boolean;
begin
  perform engine.require_operator(p_installation_id); perform engine.require_trading(p_installation_id, 'listings');
  if jsonb_typeof(p_sections) is distinct from 'object' or p_trial is null or exists (select 1 from jsonb_each(p_sections) e where e.key <> all(v_kinds) or jsonb_typeof(e.value) <> 'array') then perform engine.fail('400', 'invalid_import'); end if;
  if octet_length(p_sections::text) > 12000000 or (select sum(jsonb_array_length(value)) from jsonb_each(p_sections)) > 5000 then perform engine.fail('413', 'import_too_large'); end if;
  perform pg_advisory_xact_lock(hashtextextended('restore:' || p_installation_id, 0));
  begin
    foreach k in array v_kinds loop
      v_wait := coalesce((select jsonb_agg(e order by n) from jsonb_array_elements(coalesce(p_sections -> k, '[]')) with ordinality q(e, n) where jsonb_typeof(e) = 'object' and case k when 'collections' then e -> 'live' = 'true' when 'forms' then e -> 'live' = 'true' when 'products' then e ->> 'status' = 'approved' when 'coupons' then e ->> 'status' = 'active' and e ->> 'membershipId' is null when 'memberPlans' then e ->> 'membershipId' is null and e -> 'active' = 'true' when 'plans' then e ->> 'status' = 'active' when 'trustNeeds' then coalesce(e -> 'active', 'true') = 'true' when 'gifts' then coalesce(e -> 'active', 'true') = 'true' else true end), '[]');
      -- Things may point at each other in any order: what still waits for another is tried again after it.
      for v_pass in 1..12 loop
        v_next := '[]'; v_moved := false;
        for x in select * from jsonb_array_elements(v_wait) loop
          v_old := left(coalesce(x ->> 'imageId', x ->> 'itemId', x ->> 'formId', x ->> 'manufacturerId', x ->> 'productId', x ->> 'synonymId', x ->> 'workflowId', x ->> 'planId', x ->> 'couponId', x ->> 'needId', x ->> 'levelId', x ->> 'giftId', x ->> 'policyKey', x ->> 'key', x ->> 'slug', md5(x::text)), 200);
          if k <> 'pages' and exists (select 1 from engine.restored where installation_id = p_installation_id and kind = k and old_id = v_old) then v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', 'exists'); continue; end if;
          begin
            v_new := engine.restore_one(p_installation_id, k, x); v_moved := true;
            insert into engine.restored (installation_id, kind, old_id, new_id) select p_installation_id, k, v_old, coalesce(v_new, case k when 'pageImages' then (select image_id::text from engine.site_image where installation_id = p_installation_id and sha256 = x ->> 'sha256') else v_old end) on conflict do nothing;
            v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', case when v_new is null then 'exists' else 'new' end);
          exception when others then
            get stacked diagnostics v_code = message_text, v_detail = pg_exception_detail; if sqlstate not like 'EN%' then v_code := 'invalid_row'; v_detail := null; end if;
            if v_code in ('waits_for_another', 'collection_not_found', 'part_points_nowhere') then v_next := v_next || (x || jsonb_build_object('_why', v_code, '_at', v_detail)); else v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', 'refused', 'code', v_code, 'detail', v_detail); end if;
          end;
        end loop;
        v_wait := v_next; exit when jsonb_array_length(v_wait) = 0 or not v_moved;
      end loop;
      for x in select * from jsonb_array_elements(v_wait) loop v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', 'refused', 'code', x ->> '_why', 'detail', x ->> '_at'); end loop;
    end loop;
    -- A trial does everything and then takes it all back, so what it says is what will happen.
    if p_trial then raise exception 'trial' using errcode = 'EN000'; end if;
  exception when sqlstate 'EN000' then null; end;
  if not p_trial then perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'design_imported', jsonb_build_object('new', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'new'))); end if;
  return jsonb_build_object('applied', not p_trial, 'new', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'new'), 'exists', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'exists'), 'refused', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'refused'), 'rows', v_rows);
end $$;
create or replace function engine.restore_one(p_installation uuid, p_kind text, x jsonb) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare r jsonb; v text; v_links jsonb := '{}'; l jsonb; m record; v_page jsonb; v_id uuid;
begin
  case p_kind
  when 'pageImages' then
    if exists (select 1 from engine.site_image where installation_id = p_installation and sha256 = x ->> 'sha256') then return null; end if;
    return public.voiceup_engine_market_add_image(p_installation, x ->> 'name', x ->> 'mime', x ->> 'content') ->> 'imageId';
  when 'collections' then
    if exists (select 1 from engine.collection where installation_id = p_installation and key = x ->> 'key') then return null; end if;
    perform public.voiceup_engine_market_save_collection(p_installation, x ->> 'key', x -> 'definition', 0); return x ->> 'key';
  when 'records' then
    -- One's own file brought back: the record is still here under its own name.
    if exists (select 1 from engine.collection_item i join engine.collection c using (collection_id) where c.installation_id = p_installation and i.item_id::text = x ->> 'itemId') then return null; end if;
    for l in select * from jsonb_array_elements(coalesce(x -> 'links', '[]')) loop
      select new_id into v from engine.restored where installation_id = p_installation and kind = 'records' and old_id = l ->> 'to'; if v is null then perform engine.fail('422', 'waits_for_another'); end if;
      v_links := jsonb_set(v_links, array[l ->> 'key'], coalesce(v_links -> (l ->> 'key'), '[]') || to_jsonb(v));
    end loop;
    r := public.voiceup_engine_market_save_record(p_installation, x ->> 'collection', null, x -> 'answers', v_links, null);
    if x ->> 'status' <> 'shown' then perform public.voiceup_engine_market_record_step((r ->> 'itemId')::uuid, 'hidden', 1); end if; return r ->> 'itemId';
  when 'pages' then
    select page_id into v_id from engine.site_page where installation_id = p_installation and slug = x ->> 'slug';
    if v_id is not null and not exists (select 1 from engine.restored where installation_id = p_installation and kind = 'pageDraft' and old_id = x ->> 'slug') then return null; end if;
    v_page := case when jsonb_typeof(x -> 'content') = 'object' then x -> 'content' else x -> 'draft' end;
    -- Pictures have new names here.
    for m in select old_id, new_id from engine.restored where installation_id = p_installation and kind = 'pageImages' loop v_page := replace(v_page::text, '"' || m.old_id || '"', '"' || m.new_id || '"')::jsonb; end loop;
    if v_id is null then v_id := (public.voiceup_engine_market_save_page(p_installation, null, x ->> 'slug', v_page, (x ->> 'menuPlace')::integer, null) ->> 'pageId')::uuid; end if;
    if x -> 'live' = 'true' then perform public.voiceup_engine_market_publish_page(v_id, true, (select revision from engine.site_page where page_id = v_id)); end if; return v_id::text;
  when 'forms' then
    if exists (select 1 from engine.field_form where installation_id = p_installation and entity = x ->> 'entity' and category = array(select jsonb_array_elements_text(x -> 'category')) and latest_version > 0) then return null; end if;
    return public.voiceup_engine_market_save_form(p_installation, x ->> 'entity', x -> 'category', x -> 'fields', 0) ->> 'formId';
  when 'manufacturers' then
    if exists (select 1 from engine.manufacturer where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if;
    return public.voiceup_engine_market_save_manufacturer(p_installation, null, engine.keys_of(x, array['name', 'country', 'website', 'note', 'brands']) || jsonb_build_object('verified', x ->> 'verifiedAt' is not null), null) ->> 'manufacturerId';
  when 'products' then
    if exists (select 1 from engine.product where installation_id = p_installation and status in ('approved', 'proposed') and (code = x ->> 'code' or (x ->> 'code' is null and lower(title) = lower(x ->> 'title')))) then return null; end if;
    return public.voiceup_engine_market_save_product(p_installation, null, engine.keys_of(x, array['title', 'description', 'category', 'brand', 'model', 'code', 'facts']), null) ->> 'productId';
  when 'synonyms' then
    select array_agg(w order by w)::text into v from jsonb_array_elements_text(x -> 'words') w; if exists (select 1 from engine.search_synonym s where s.installation_id = p_installation and (select array_agg(w order by w)::text from unnest(s.words) w) = v) then return null; end if;
    perform public.voiceup_engine_market_search_settings(p_installation, coalesce((select jsonb_agg(to_jsonb(words)) from engine.search_synonym where installation_id = p_installation), '[]') || jsonb_build_array(x -> 'words')); return v;
  when 'workflows' then
    r := x -> 'versions' -> (greatest(coalesce((x ->> 'liveVersion')::integer, jsonb_array_length(x -> 'versions')), 1) - 1); if exists (select 1 from engine.workflow where installation_id = p_installation and key = r ->> 'key') then return null; end if;
    return public.voiceup_engine_market_save_workflow(p_installation, r, null) ->> 'workflowId';
  when 'memberPlans' then
    if exists (select 1 from engine.member_plan where installation_id = p_installation and membership_id is null and lower(name) = lower(x ->> 'name')) then return null; end if;
    return public.voiceup_engine_market_save_member_plan(p_installation, 'marketplace', null, engine.keys_of(x, array['name', 'about', 'priceMinor', 'currency', 'every', 'offBps']), null) ->> 'planId';
  when 'plans' then
    if exists (select 1 from engine.commercial_plan where issuer_type = 'marketplace' and issuer_id = p_installation and plan_key = x ->> 'planKey') then return null; end if;
    return public.voiceup_engine_commercial_create_plan('marketplace', p_installation, engine.keys_of(x, array['name', 'priceMinor', 'currency', 'trialDays', 'graceDays', 'commissionBps', 'limits', 'features']) || jsonb_build_object('key', x ->> 'planKey', 'interval', x ->> 'billingInterval')) ->> 'planId';
  when 'coupons' then
    if exists (select 1 from engine.coupon where installation_id = p_installation and code = x ->> 'code') then return null; end if;
    return public.voiceup_engine_market_create_coupon(p_installation, engine.keys_of(x, array['code', 'kind', 'value', 'currency', 'category', 'minMinor', 'maxOffMinor', 'firstOrderOnly', 'maxUses', 'maxPerBuyer', 'endsAt'])) ->> 'couponId';
  when 'look' then
    r := x - '_why' - '_at'; if r ? 'logo' then r := r || jsonb_build_object('logo', (select new_id from engine.restored where installation_id = p_installation and kind = 'pageImages' and old_id = x ->> 'logo')); end if;
    perform public.voiceup_engine_market_save_look(p_installation, jsonb_strip_nulls(r)); return 'look';
  when 'layout' then
    if exists (select 1 from engine.portal_layout where installation_id = p_installation and portal = x ->> 'portal') then return null; end if; perform public.voiceup_engine_market_layout(p_installation, x ->> 'portal', engine.keys_of(x, array['sections', 'hidden'])); return x ->> 'portal';
  when 'helpTopics' then perform public.voiceup_engine_market_help_settings(p_installation, engine.keys_of(x, array['answerHours', 'topics'])); return 'help';
  when 'supplySetting' then perform public.voiceup_engine_market_drop_setting(p_installation, engine.keys_of(x, array['open', 'nameSupplier', 'supplierBps'])); return 'supply';
  when 'trustNeeds' then
    if exists (select 1 from engine.trust_need where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if;
    return public.voiceup_engine_market_save_need(p_installation, null, engine.keys_of(x, array['name', 'help', 'kind', 'needed', 'public', 'dated'])) ->> 'needId';
  when 'rewardSetting' then
    if exists (select 1 from engine.reward_setting where installation_id = p_installation) then return null; end if; perform public.voiceup_engine_market_save_rewards(p_installation, 'setting', null, engine.keys_of(x, array['active', 'currency', 'minorPerPoint', 'pointWorthMinor', 'leastPoints', 'restDays', 'friendPoints', 'inviterPoints', 'inviteLeastMinor', 'inviteMonthCap', 'partnerBps', 'partnerDays', 'terms'])); return 'rewards';
  when 'rewardLevels' then
    if exists (select 1 from engine.reward_level where installation_id = p_installation and (lower(name) = lower(x ->> 'name') or points = (x ->> 'points')::integer)) then return null; end if; return public.voiceup_engine_market_save_rewards(p_installation, 'level', null, engine.keys_of(x, array['name', 'points'])) ->> 'id';
  when 'gifts' then
    if exists (select 1 from engine.gift where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if; r := engine.keys_of(x, array['name', 'about', 'points', 'stock']);
    if x ->> 'levelId' is not null then select new_id into v from engine.restored where installation_id = p_installation and kind = 'rewardLevels' and old_id = x ->> 'levelId'; if v is null then perform engine.fail('422', 'waits_for_another'); end if; r := r || jsonb_build_object('levelId', v); end if;
    return public.voiceup_engine_market_save_rewards(p_installation, 'gift', null, r) ->> 'id';
  when 'policies' then
    if exists (select 1 from engine.policy_version where installation_id = p_installation and policy_key = x ->> 'policyKey') then return null; end if;
    perform public.voiceup_engine_market_save_policy(p_installation, x ->> 'policyKey', engine.keys_of(x, array['body', 'neededTo', 'reviewedBy']), 0); return x ->> 'policyKey';
  end case;
end $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_ai', 'voiceup_engine_market_save_ai', 'voiceup_engine_market_ai_begin', 'voiceup_engine_ai_end', 'voiceup_engine_market_messages', 'voiceup_engine_market_save_messages', 'voiceup_engine_market_message_choices', 'voiceup_engine_market_message_choose', 'voiceup_engine_market_message_confirm', 'voiceup_engine_market_message_stop', 'voiceup_engine_message_work', 'voiceup_engine_message_done', 'voiceup_engine_message_report', 'voiceup_engine_market_here', 'voiceup_engine_market_remarks', 'voiceup_engine_market_layout']::text[])) or (n.nspname = 'engine' and p.proname = any(array['ai_task_for', 'ai_spent', 'message_kind', 'after_quiet', 'message_queue', 'masked', 'message_tidy']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_message_work', 'voiceup_engine_message_done', 'voiceup_engine_message_report', 'voiceup_engine_ai_end') then array['service_role'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
