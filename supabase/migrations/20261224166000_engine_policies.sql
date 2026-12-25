-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): a marketplace's own policies, acceptance records, privacy requests, how long
-- notices are kept, and removal of contact details. Extends 20261224165000. Isolated: not in the active migrations folder, not applied
-- to any hosted database.
--
-- This is a framework, not legal advice, and claims no compliance with any law. No policy text is supplied, nothing is required, no
-- record is deleted and removal of contact details is off until a marketplace owner chooses otherwise.
begin;

create table engine.policy_version (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  policy_key text not null check (policy_key in ('terms', 'privacy', 'returns', 'seller_terms', 'buyer_protection', 'tax', 'commercial')),
  version integer not null check (version > 0),
  body jsonb not null,
  needed_to text check (needed_to in ('order', 'sell')),
  reviewed_by text not null default '' check (char_length(reviewed_by) <= 200),
  effective_at timestamptz not null,
  created_by uuid not null, created_at timestamptz not null default now(),
  primary key (installation_id, policy_key, version)
);
create table engine.consent (
  consent_id bigint generated always as identity primary key,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  installation_id uuid not null, policy_key text not null, version integer not null,
  action text not null check (action in ('accepted', 'withdrawn')),
  at timestamptz not null default now(),
  foreign key (installation_id, policy_key, version) references engine.policy_version on delete restrict
);
create index consent_account_idx on engine.consent (account_id, installation_id, policy_key, consent_id desc);
create table engine.policy_setting (
  installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict,
  keep_notices_days integer check (keep_notices_days between 30 and 3650),
  answer_days integer not null default 30 check (answer_days between 1 and 90),
  removal_on boolean not null default false,
  updated_at timestamptz not null default now()
);
create table engine.privacy_request (
  request_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  kind text not null check (kind in ('copy', 'correct', 'remove')),
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'done', 'refused')),
  answer text not null default '' check (char_length(answer) <= 1000),
  removed integer, due_at timestamptz not null, created_at timestamptz not null default now(), closed_at timestamptz
);
create unique index privacy_request_open_idx on engine.privacy_request (installation_id, account_id, kind) where status = 'open';
do $$ declare t text; r text; begin
  create trigger policy_version_append_only before update or delete on engine.policy_version for each row execute function engine.append_only();
  create trigger consent_append_only before update or delete on engine.consent for each row execute function engine.append_only();
  foreach t in array array['policy_version', 'consent', 'policy_setting', 'privacy_request'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

create function engine.live_policies(p_installation uuid) returns setof engine.policy_version language sql stable set search_path = pg_catalog, engine as $$
  select distinct on (policy_key) * from engine.policy_version where installation_id = p_installation and effective_at <= now() order by policy_key, version desc
$$;
create function engine.accepted(p_account uuid, p_installation uuid, p_key text, p_version integer) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select coalesce((select action = 'accepted' and version = p_version from engine.consent where account_id = p_account and installation_id = p_installation and policy_key = p_key order by consent_id desc limit 1), false)
$$;
create function engine.require_policies(p_account uuid, p_installation uuid, p_for text) returns void language plpgsql stable set search_path = pg_catalog, engine as $$
declare v text;
begin
  select policy_key into v from engine.live_policies(p_installation) where needed_to = p_for and not engine.accepted(p_account, p_installation, policy_key, version) limit 1;
  if v is not null then perform engine.fail('403', 'policy_not_accepted', v); end if;
end $$;
create function engine.policy_gate() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_table_name = 'trade_order' then perform engine.require_policies((to_jsonb(new) ->> 'buyer_account')::uuid, new.installation_id, 'order');
  elsif tg_table_name = 'listing' then perform engine.require_policies(engine.member_account((to_jsonb(new) ->> 'membership_id')::uuid), new.installation_id, 'sell');
  else perform engine.require_policies((to_jsonb(new) ->> 'account_id')::uuid, new.installation_id, 'sell'); end if;
  return new;
end $$;
create trigger order_policy_gate before insert on engine.trade_order for each row execute function engine.policy_gate();
create trigger listing_policy_gate before insert on engine.listing for each row execute function engine.policy_gate();
create trigger application_policy_gate before insert on engine.participant_application for each row execute function engine.policy_gate();

create function public.voiceup_engine_market_save_policy(p_installation_id uuid, p_key text, p_input jsonb, p_expected_version integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare n integer; v_at timestamptz;
begin
  perform engine.require_operator(p_installation_id);
  perform engine.only_keys(p_input, array['body', 'neededTo', 'reviewedBy', 'effectiveAt']);
  if not engine.form_label_ok(p_input -> 'body', 40000) then perform engine.fail('400', 'invalid_policy'); end if;
  perform pg_advisory_xact_lock(hashtextextended('policy:' || p_installation_id || coalesce(p_key, ''), 0));
  select coalesce(max(version), 0) into n from engine.policy_version where installation_id = p_installation_id and policy_key = p_key;
  if n is distinct from coalesce(p_expected_version, 0) then perform engine.fail('409', 'policy_version_conflict', n::text); end if;
  begin
    v_at := greatest(coalesce((p_input ->> 'effectiveAt')::timestamptz, now()), now());
    insert into engine.policy_version (installation_id, policy_key, version, body, needed_to, reviewed_by, effective_at, created_by) values (p_installation_id, p_key, n + 1, p_input -> 'body', p_input ->> 'neededTo', btrim(coalesce(p_input ->> 'reviewedBy', '')), v_at, auth.uid());
  exception when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_policy'); end;
  return jsonb_build_object('version', n + 1);
end $$;
-- Policies are public. What is still to be accepted is said only to a signed-in person about themselves.
create function public.voiceup_engine_market_policies(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := case when auth.uid() is not null then engine.actor_account(auth.uid()) end;
begin
  if not exists (select 1 from engine.marketplace m join engine.installation i using (installation_id) where m.installation_id = p_installation_id and i.status = 'active') then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', p.policy_key, 'version', p.version, 'body', p.body, 'neededTo', p.needed_to, 'reviewed', p.reviewed_by <> '', 'effectiveAt', p.effective_at, 'accepted', v_me is not null and engine.accepted(v_me, p_installation_id, p.policy_key, p.version)) order by p.policy_key) from engine.live_policies(p_installation_id) p), '[]');
end $$;
create function public.voiceup_engine_market_consent(p_installation_id uuid, p_key text, p_version integer, p_accept boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); p engine.policy_version;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into p from engine.live_policies(p_installation_id) where policy_key = p_key;
  if p.version is null or p_accept is null then perform engine.fail('404', 'policy_not_found'); end if;
  -- Nobody accepts a text that was replaced while they were reading.
  if p.version is distinct from p_version then perform engine.fail('409', 'policy_version_conflict', p.version::text); end if;
  if engine.accepted(v_me, p_installation_id, p_key, p_version) <> p_accept then insert into engine.consent (account_id, installation_id, policy_key, version, action) values (v_me, p_installation_id, p_key, p_version, case when p_accept then 'accepted' else 'withdrawn' end); end if;
  return jsonb_build_object('accepted', p_accept);
end $$;
create function public.voiceup_engine_market_policy_settings(p_installation_id uuid, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.policy_setting;
begin
  perform engine.require_operator(p_installation_id);
  if p_input is not null then
    perform engine.only_keys(p_input, array['keepNoticesDays', 'answerDays', 'removalOn']);
    begin insert into engine.policy_setting (installation_id, keep_notices_days, answer_days, removal_on) values (p_installation_id, (p_input ->> 'keepNoticesDays')::integer, coalesce((p_input ->> 'answerDays')::integer, 30), coalesce((p_input ->> 'removalOn')::boolean, false))
      on conflict (installation_id) do update set keep_notices_days = excluded.keep_notices_days, answer_days = excluded.answer_days, removal_on = excluded.removal_on, updated_at = now();
    exception when check_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_policy'); end;
  end if;
  select * into s from engine.policy_setting where installation_id = p_installation_id;
  return jsonb_build_object('keepNoticesDays', s.keep_notices_days, 'answerDays', coalesce(s.answer_days, 30), 'removalOn', coalesce(s.removal_on, false),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('key', p.policy_key, 'version', p.version, 'body', p.body, 'neededTo', p.needed_to, 'reviewedBy', p.reviewed_by, 'effectiveAt', p.effective_at, 'accepted', (select count(*) from (select distinct on (c.account_id) c.action, c.version from engine.consent c where c.installation_id = p_installation_id and c.policy_key = p.policy_key order by c.account_id, c.consent_id desc) x where x.action = 'accepted' and x.version = p.version)) order by p.policy_key, p.version desc) from engine.policy_version p where p.installation_id = p_installation_id), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('requestId', q.request_id, 'kind', q.kind, 'note', q.note, 'status', q.status, 'answer', q.answer, 'dueAt', q.due_at, 'late', q.status = 'open' and q.due_at < now(), 'who', engine.account_email(q.account_id), 'createdAt', q.created_at) order by q.status = 'open' desc, q.due_at) from engine.privacy_request q where q.installation_id = p_installation_id), '[]'));
end $$;
create function public.voiceup_engine_market_privacy_request(p_installation_id uuid, p_kind text, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); q engine.privacy_request;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_kind is not null then
    if not exists (select 1 from engine.marketplace where installation_id = p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
    begin insert into engine.privacy_request (installation_id, account_id, kind, note, due_at) values (p_installation_id, v_me, p_kind, btrim(coalesce(p_note, '')), now() + make_interval(days => coalesce((select answer_days from engine.policy_setting where installation_id = p_installation_id), 30))) returning * into q;
    exception when unique_violation then perform engine.fail('409', 'request_already_open'); when check_violation then perform engine.fail('400', 'invalid_input'); end;
    perform engine.tell_operators(p_installation_id, 'privacy_request', q.request_id, p_kind);
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('requestId', x.request_id, 'kind', x.kind, 'note', x.note, 'status', x.status, 'answer', x.answer, 'dueAt', x.due_at, 'createdAt', x.created_at) order by x.created_at desc) from engine.privacy_request x where x.installation_id = p_installation_id and x.account_id = v_me), '[]');
end $$;
-- Removing contact details touches only finished orders, only when the owner has switched it on, and never invoices, which may have to be kept.
create function public.voiceup_engine_market_answer_privacy(p_request_id uuid, p_done boolean, p_answer text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare q engine.privacy_request; n integer;
begin
  select * into q from engine.privacy_request where request_id = p_request_id for update;
  if not found then perform engine.fail('404', 'request_not_found'); end if;
  perform engine.require_operator(q.installation_id);
  if q.status <> 'open' then perform engine.fail('422', 'request_closed'); end if;
  if p_done is null or char_length(btrim(coalesce(p_answer, ''))) not between 1 and 1000 then perform engine.fail('400', 'reason_required'); end if;
  if p_done and q.kind = 'remove' then
    if not coalesce((select removal_on from engine.policy_setting where installation_id = q.installation_id), false) then perform engine.fail('403', 'removal_is_off'); end if;
    update engine.order_detail d set contact = null from engine.trade_order o where o.order_id = d.order_id and o.installation_id = q.installation_id and o.buyer_account = q.account_id and o.status in ('completed', 'cancelled') and d.contact is not null; get diagnostics n = row_count;
    update engine.checkout k set contact = '{}' where k.installation_id = q.installation_id and k.buyer_account = q.account_id and not exists (select 1 from engine.order_detail d join engine.trade_order o using (order_id) where d.checkout_id = k.checkout_id and o.status not in ('completed', 'cancelled'));
  end if;
  update engine.privacy_request set status = case when p_done then 'done' else 'refused' end, answer = btrim(p_answer), removed = n, closed_at = now() where request_id = p_request_id;
  perform engine.tell(q.account_id, q.installation_id, 'privacy_answered', q.request_id, q.kind);
  return jsonb_build_object('removed', n);
end $$;
create function public.voiceup_engine_retention_tick(p_limit integer default 1000) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare n integer;
begin
  delete from engine.notice where notice_id in (select x.notice_id from engine.notice x join engine.policy_setting s using (installation_id) where s.keep_notices_days is not null and x.created_at < now() - make_interval(days => s.keep_notices_days) order by x.notice_id limit least(greatest(p_limit, 1), 10000));
  get diagnostics n = row_count; return jsonb_build_object('notices', n);
end $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_policy', 'voiceup_engine_market_policies', 'voiceup_engine_market_consent', 'voiceup_engine_market_policy_settings', 'voiceup_engine_market_privacy_request', 'voiceup_engine_market_answer_privacy', 'voiceup_engine_retention_tick'])) or (n.nspname = 'engine' and p.proname in ('live_policies', 'accepted', 'require_policies', 'policy_gate')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case f.proname when 'voiceup_engine_retention_tick' then array['service_role'] when 'voiceup_engine_market_policies' then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
