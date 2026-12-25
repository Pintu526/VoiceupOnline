-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): a help desk between people and the marketplace, and public questions about goods.
-- Extends 20261224173000. Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.help_setting (installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, answer_hours integer not null default 48 check (answer_hours between 1 and 720), topics jsonb not null default '[]' check (jsonb_typeof(topics) = 'array'));
create table engine.help_request (
  request_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, number integer not null,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, order_id uuid references engine.trade_order(order_id) on delete restrict, topic text not null default '' check (char_length(topic) <= 60), title text not null check (char_length(btrim(title)) between 3 and 160),
  status text not null default 'open' check (status in ('open', 'answered', 'solved')), urgent boolean not null default false, helper uuid references public.voiceup_accounts(account_id) on delete restrict,
  waits_since timestamptz default now(), first_answer_at timestamptz, solved_at timestamptz, rating integer check (rating between 1 and 5), revision integer not null default 1, creation_key text not null check (char_length(creation_key) between 8 and 128), created_at timestamptz not null default now(),
  unique (installation_id, number), unique (installation_id, account_id, creation_key)
);
create index help_request_open_idx on engine.help_request (installation_id, urgent desc, waits_since) where status = 'open';
create index help_request_account_idx on engine.help_request (account_id, created_at desc);
create table engine.help_message (
  message_id bigint generated always as identity primary key, request_id uuid not null references engine.help_request(request_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, by_desk boolean not null, internal boolean not null default false check (by_desk or not internal), body text not null check (char_length(btrim(body)) between 1 and 4000), at timestamptz not null default now()
);
create index help_message_idx on engine.help_message (request_id, message_id);
create table engine.question (
  question_id uuid primary key default gen_random_uuid(), listing_id uuid not null references engine.listing(listing_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 3 and 500), answer text check (char_length(btrim(answer)) between 1 and 1000), answered_at timestamptz, hidden boolean not null default false, at timestamptz not null default clock_timestamp()
);
create index question_listing_idx on engine.question (listing_id, at desc);
do $$ declare t text; r text; begin
  create trigger help_message_append_only before update or delete on engine.help_message for each row execute function engine.append_only();
  foreach t in array array['help_setting', 'help_request', 'help_message', 'question'] loop
    execute format('alter table engine.%I enable row level security', t); execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if; end loop;
  end loop;
end $$;

create function engine.help_json(h engine.help_request, p_desk boolean) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('requestId', h.request_id, 'number', h.number, 'title', h.title, 'topic', h.topic, 'status', h.status, 'urgent', h.urgent, 'orderId', h.order_id, 'order', (select title from engine.trade_order where order_id = h.order_id), 'at', h.created_at, 'solvedAt', h.solved_at, 'rating', h.rating, 'revision', h.revision)
    || case when p_desk then jsonb_build_object('waitsSince', h.waits_since, 'mine', coalesce(h.helper = engine.actor_account(auth.uid()), false), 'taken', h.helper is not null, 'late', h.status = 'open' and h.waits_since < now() - make_interval(hours => coalesce((select answer_hours from engine.help_setting where installation_id = h.installation_id), 48)), 'who', 'P-' || upper(left(md5(h.account_id::text || h.installation_id::text), 6))) else '{}' end
$$;
create function engine.my_help(p_request uuid) returns engine.help_request language plpgsql set search_path = pg_catalog, engine as $$
declare h engine.help_request;
begin
  select * into h from engine.help_request where request_id = p_request for update;
  if not found or auth.uid() is null or not (h.account_id = engine.actor_account(auth.uid()) or engine.is_operator(h.installation_id)) then perform engine.fail('404', 'request_not_found'); end if; return h;
end $$;
create function public.voiceup_engine_market_help(p_installation_id uuid, p_desk boolean, p_status text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); s engine.help_setting;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; if p_desk then perform engine.require_operator(p_installation_id); end if;
  select * into s from engine.help_setting where installation_id = p_installation_id;
  return jsonb_build_object('topics', coalesce(s.topics, '[]'), 'answerHours', coalesce(s.answer_hours, 48),
    'requests', coalesce((select jsonb_agg(engine.help_json(h, coalesce(p_desk, false)) order by h.status = 'solved', h.status <> 'open', h.urgent desc, h.waits_since, h.created_at desc) from (select * from engine.help_request q where q.installation_id = p_installation_id and (p_desk or q.account_id = v_me) and (p_status is null or q.status = p_status) order by q.status = 'solved', q.created_at desc limit 200) h), '[]'))
    || case when p_desk then jsonb_build_object('figures', (select jsonb_build_object('open', count(*) filter (where status = 'open'), 'late', count(*) filter (where status = 'open' and waits_since < now() - make_interval(hours => coalesce(s.answer_hours, 48))), 'medianHours', round((percentile_cont(0.5) within group (order by extract(epoch from first_answer_at - created_at)) / 3600)::numeric, 1), 'rating', round(avg(rating), 1)) from engine.help_request where installation_id = p_installation_id and created_at > now() - interval '90 days')) else '{}' end;
end $$;
create function public.voiceup_engine_market_ask_help(p_installation_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); h engine.help_request; n integer;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; if not exists (select 1 from engine.marketplace where installation_id = p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  if coalesce(char_length(p_idempotency_key), 0) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if; perform engine.only_keys(p_input, array['title', 'body', 'topic', 'orderId']);
  perform pg_advisory_xact_lock(hashtextextended('help:' || p_installation_id, 0));
  select * into h from engine.help_request where installation_id = p_installation_id and account_id = v_me and creation_key = p_idempotency_key; if found then return engine.help_json(h, false); end if;
  if (select count(*) from engine.help_request where account_id = v_me and created_at > now() - interval '1 day') >= 10 then perform engine.fail('429', 'too_many_requests'); end if;
  if p_input ->> 'orderId' is not null and not exists (select 1 from engine.trade_order o where o.order_id::text = p_input ->> 'orderId' and o.installation_id = p_installation_id and (o.buyer_account = v_me or engine.owns_membership(o.membership_id))) then perform engine.fail('404', 'order_not_found'); end if;
  select coalesce(max(number), 0) + 1 into n from engine.help_request where installation_id = p_installation_id;
  begin insert into engine.help_request (installation_id, number, account_id, order_id, topic, title, creation_key) values (p_installation_id, n, v_me, (p_input ->> 'orderId')::uuid, btrim(coalesce(p_input ->> 'topic', '')), btrim(p_input ->> 'title'), p_idempotency_key) returning * into h;
    insert into engine.help_message (request_id, account_id, by_desk, body) values (h.request_id, v_me, false, btrim(p_input ->> 'body'));
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_request'); end;
  perform engine.tell_operators(p_installation_id, 'help_new', h.request_id, h.title); return engine.help_json(h, false);
end $$;
create function public.voiceup_engine_market_help_messages(p_request_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.help_request := engine.my_help(p_request_id); v_desk boolean := engine.is_operator(h.installation_id);
begin
  -- Notes among helpers never reach the person who asked, not even as a gap.
  return engine.help_json(h, v_desk) || jsonb_build_object('messages', (select jsonb_agg(jsonb_build_object('desk', m.by_desk, 'internal', m.internal, 'body', m.body, 'at', m.at) order by m.message_id) from engine.help_message m where m.request_id = p_request_id and (v_desk or not m.internal)));
end $$;
create function public.voiceup_engine_market_help_step(p_request_id uuid, p_step text, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.help_request := engine.my_help(p_request_id); v_me uuid := engine.actor_account(auth.uid()); v_own boolean := h.account_id = v_me; v_desk boolean := engine.is_operator(h.installation_id) and not v_own; v_body text := btrim(coalesce(p_input ->> 'body', ''));
begin
  if h.revision is distinct from p_expected_revision then perform engine.fail('409', 'request_revision_conflict', h.revision::text); end if; perform engine.only_keys(coalesce(p_input, '{}'), array['body', 'internal', 'urgent', 'rating']);
  if p_step in ('write', 'solve') and v_body <> '' then
    begin insert into engine.help_message (request_id, account_id, by_desk, internal, body) values (p_request_id, v_me, v_desk, v_desk and coalesce((p_input ->> 'internal')::boolean, false), v_body); exception when check_violation then perform engine.fail('400', 'invalid_request'); end;
  elsif p_step = 'write' then perform engine.fail('400', 'invalid_request'); end if;
  if p_step = 'write' then
    if v_desk and coalesce((p_input ->> 'internal')::boolean, false) then null;
    elsif v_desk then update engine.help_request set status = 'answered', waits_since = null, first_answer_at = coalesce(first_answer_at, now()), helper = coalesce(helper, v_me), solved_at = null where request_id = p_request_id; perform engine.tell(h.account_id, h.installation_id, 'help_answer', p_request_id, h.title);
    -- An answer after "solved" opens it again: nobody has to start over.
    else update engine.help_request set status = 'open', waits_since = coalesce(waits_since, now()), solved_at = null where request_id = p_request_id; if h.helper is not null then perform engine.tell(h.helper, h.installation_id, 'help_new', p_request_id, h.title); else perform engine.tell_operators(h.installation_id, 'help_new', p_request_id, h.title); end if; end if;
  elsif p_step = 'solve' and h.status <> 'solved' then
    update engine.help_request set status = 'solved', solved_at = now(), waits_since = null, first_answer_at = case when v_desk and v_body <> '' then coalesce(first_answer_at, now()) else first_answer_at end where request_id = p_request_id; if v_desk then perform engine.tell(h.account_id, h.installation_id, 'help_solved', p_request_id, h.title); end if;
  elsif p_step = 'take' and v_desk then update engine.help_request set helper = case when helper = v_me then null else v_me end where request_id = p_request_id;
  elsif p_step = 'urgent' and v_desk then update engine.help_request set urgent = not urgent where request_id = p_request_id;
  elsif p_step = 'rate' and v_own and h.status = 'solved' and p_input ->> 'rating' ~ '^[1-5]$' then update engine.help_request set rating = (p_input ->> 'rating')::integer where request_id = p_request_id;
  else perform engine.fail('422', 'step_not_allowed'); end if;
  update engine.help_request set revision = revision + 1 where request_id = p_request_id returning * into h; return engine.help_json(h, v_desk);
end $$;
create function public.voiceup_engine_market_help_settings(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['answerHours', 'topics']);
  if jsonb_typeof(p_input -> 'topics') is distinct from 'array' or jsonb_array_length(p_input -> 'topics') > 20 or exists (select 1 from jsonb_array_elements(p_input -> 'topics') x where jsonb_typeof(x) <> 'string' or char_length(btrim(x #>> '{}')) not between 1 and 60) then perform engine.fail('400', 'invalid_request'); end if;
  begin insert into engine.help_setting (installation_id, answer_hours, topics) values (p_installation_id, (p_input ->> 'answerHours')::integer, p_input -> 'topics') on conflict (installation_id) do update set answer_hours = excluded.answer_hours, topics = excluded.topics;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_request'); end; return jsonb_build_object('saved', true);
end $$;

create function public.voiceup_engine_market_questions(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; v_me uuid := case when auth.uid() is not null then engine.actor_account(auth.uid()) end; v_own boolean;
begin
  select * into l from engine.listing where listing_id = p_listing_id; v_own := v_me is not null and (engine.owns_membership(l.membership_id) or engine.is_operator(l.installation_id));
  if l.listing_id is null or not engine.marketplace_live(l.installation_id) or not (l.status = 'published' or coalesce(v_own, false)) then perform engine.fail('404', 'listing_not_found'); end if;
  -- The public sees answered questions; a question alone is seen by who asked and who can answer.
  return jsonb_build_object('mayAsk', v_me is not null and not engine.owns_membership(l.membership_id), 'mayAnswer', v_me is not null and engine.owns_membership(l.membership_id), 'mayHide', v_me is not null and engine.is_operator(l.installation_id),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('questionId', q.question_id, 'body', q.body, 'answer', q.answer, 'at', q.at, 'mine', coalesce(q.account_id = v_me, false), 'hidden', q.hidden) order by q.answer is null desc, q.at desc) from (select * from engine.question where listing_id = p_listing_id and ((answer is not null and not hidden) or account_id = v_me or v_own) order by at desc limit 100) q), '[]'));
end $$;
create function public.voiceup_engine_market_ask(p_listing_id uuid, p_body text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; v_me uuid := engine.actor_account(auth.uid()); q engine.question;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; select * into l from engine.listing where listing_id = p_listing_id and status = 'published'; if not found then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(l.installation_id, 'listings'); if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if; perform pg_advisory_xact_lock(hashtextextended('ask:' || v_me, 0));
  if (select count(*) from engine.question where account_id = v_me and at > now() - interval '1 day') >= 20 then perform engine.fail('429', 'too_many_requests'); end if;
  if exists (select 1 from engine.question where listing_id = p_listing_id and account_id = v_me and lower(btrim(body)) = lower(btrim(p_body))) then perform engine.fail('409', 'asked_already'); end if;
  begin insert into engine.question (listing_id, account_id, body) values (p_listing_id, v_me, btrim(p_body)) returning * into q; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_request'); end;
  insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(l.membership_id), l.installation_id, 'question_new', p_listing_id, left(l.title, 160)); return jsonb_build_object('questionId', q.question_id);
end $$;
create function public.voiceup_engine_market_answer(p_question_id uuid, p_answer text, p_hide boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare q engine.question; l engine.listing;
begin
  select * into q from engine.question where question_id = p_question_id for update; select * into l from engine.listing where listing_id = q.listing_id; if q.question_id is null or auth.uid() is null or not (engine.owns_membership(l.membership_id) or engine.is_operator(l.installation_id)) then perform engine.fail('404', 'question_not_found'); end if;
  if p_hide is not null then if not engine.is_operator(l.installation_id) then perform engine.fail('403', 'owner_only'); end if; update engine.question set hidden = p_hide where question_id = p_question_id; return jsonb_build_object('hidden', p_hide); end if;
  if not engine.owns_membership(l.membership_id) then perform engine.fail('403', 'seller_only'); end if;
  begin update engine.question set answer = nullif(btrim(p_answer), ''), answered_at = now() where question_id = p_question_id returning * into q; exception when check_violation then perform engine.fail('400', 'invalid_request'); end;
  if q.answer is not null then perform engine.tell(q.account_id, l.installation_id, 'question_answer', q.listing_id, l.title); end if; return jsonb_build_object('answered', q.answer is not null);
end $$;

create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms', 'rentals', 'memberPlans', 'collections', 'records', 'pages', 'pageImages', 'parcels', 'policies', 'helpRequests', 'questions']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers', 'digitalGoods', 'digitalKeys', 'rentals', 'memberPlans', 'planMembers', 'parcels', 'weights', 'questions']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches', 'rentals', 'memberships', 'repeatOrders', 'records', 'parcels', 'addresses', 'helpRequests', 'questions']
    when 'business' then array['business', 'categories', 'team', 'plans', 'marketplaces', 'licences', 'subscriptions', 'events'] end
$$;
create or replace function engine.export_extra(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select '(select membership_id from engine.membership where installation_id = $1 and account_id = $2)' mine, '(select m.team_id from engine.buying_member m join engine.buying_team t using (team_id) where t.installation_id = $1 and m.account_id = $2 and m.active and m.role = ''admin'')' teams)
  select case p_section
    when 'forms' then 'select v.form_id::text || lpad(v.version::text, 6, ''0''), engine.camel(to_jsonb(v) - ''created_by'') || jsonb_build_object(''entity'', f.entity, ''category'', f.category, ''live'', f.live_version = v.version) from engine.field_form_version v join engine.field_form f using (form_id) where f.installation_id = $1'
    when 'listingAnswers' then 'select a.subject_id::text, jsonb_build_object(''listingId'', a.subject_id, ''answers'', a.answers) from engine.field_answer a join engine.listing l on l.listing_id = a.subject_id where a.installation_id = $1' || case p_scope when 'seller' then ' and l.membership_id in ' || s.mine else '' end
    when 'warehouses' then 'select w.warehouse_id::text, engine.camel(to_jsonb(w)) from engine.warehouse w where w.membership_id in ' || s.mine
    when 'stockLots' then 'select b.lot_id::text, engine.camel(to_jsonb(b)) from engine.stock_lot b join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'stockLedger' then 'select lpad(n.entry_id::text, 20, ''0''), engine.camel(to_jsonb(n) - ''actor'' - ''source_key'') from engine.stock_entry n join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'products' then 'select p.product_id::text, engine.camel(to_jsonb(p) - ''proposed_by'') || jsonb_build_object(''brand'', (select name from engine.brand b where b.brand_id = p.brand_id)) from engine.product p where p.installation_id = $1'
    when 'manufacturers' then 'select m.manufacturer_id::text, engine.camel(to_jsonb(m)) || jsonb_build_object(''brands'', coalesce((select jsonb_agg(b.name order by b.name) from engine.brand b where b.manufacturer_id = m.manufacturer_id), ''[]'')) from engine.manufacturer m where m.installation_id = $1'
    when 'offers' then 'select o.listing_id::text, engine.camel(to_jsonb(o)) from engine.product_offer o join engine.listing l using (listing_id) where l.installation_id = $1' || case p_scope when 'seller' then ' and l.membership_id in ' || s.mine else '' end
    when 'synonyms' then 'select y.synonym_id::text, engine.camel(to_jsonb(y)) from engine.search_synonym y where y.installation_id = $1'
    when 'collections' then 'select c.key || lpad(v.version::text, 6, ''0''), jsonb_build_object(''key'', c.key, ''version'', v.version, ''live'', v.version = c.live_version, ''definition'', v.definition, ''at'', v.at) from engine.collection_version v join engine.collection c using (collection_id) where c.installation_id = $1'
    when 'records' then 'select i.item_id::text, jsonb_build_object(''itemId'', i.item_id, ''collection'', c.key, ''answers'', i.answers, ''status'', i.status, ''at'', i.created_at, ''links'', coalesce((select jsonb_agg(jsonb_build_object(''key'', l.key, ''to'', l.to_item) order by l.key, l.place) from engine.collection_link l where l.item_id = i.item_id), ''[]'')) from engine.collection_item i join engine.collection c using (collection_id) where c.installation_id = $1' || case p_scope when 'buyer' then ' and i.account_id = $2' else '' end
    when 'pages' then 'select s.page_id::text, jsonb_build_object(''slug'', s.slug, ''menuPlace'', s.menu_place, ''live'', s.live_version is not null, ''draft'', s.draft, ''content'', (select v.content from engine.site_page_version v where v.page_id = s.page_id and v.version = s.live_version)) from engine.site_page s where s.installation_id = $1'
    when 'pageImages' then 'select m.image_id::text, jsonb_build_object(''imageId'', m.image_id, ''name'', m.name, ''mime'', m.mime, ''sha256'', m.sha256, ''content'', encode(m.content, ''base64'')) from engine.site_image m where m.installation_id = $1'
    when 'parcels' then 'select p.parcel_id::text, engine.camel(to_jsonb(p) - ''code'' - ''wrong_codes'') || jsonb_build_object(''events'', (select jsonb_agg(engine.camel(to_jsonb(e) - ''source_key'' - ''parcel_id'' - ''event_id'') order by e.event_id) from engine.parcel_event e where e.parcel_id = p.parcel_id)) from engine.parcel p join engine.trade_order o using (order_id) where o.installation_id = $1' || case p_scope when 'seller' then ' and o.membership_id in ' || s.mine when 'buyer' then ' and o.buyer_account = $2' else '' end
    when 'weights' then 'select w.listing_id::text, engine.camel(to_jsonb(w)) from engine.listing_weight w join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'addresses' then 'select a.address_id::text, engine.camel(to_jsonb(a) - ''account_id'') from engine.address a where a.account_id = $2 and $1 is not null'
    when 'policies' then 'select v.policy_key, engine.camel(to_jsonb(v) - ''created_by'' - ''installation_id'') from (select distinct on (policy_key) * from engine.policy_version where installation_id = $1 and effective_at <= now() order by policy_key, version desc) v where true'
    when 'helpRequests' then 'select h.request_id::text, engine.camel(to_jsonb(h) - ''account_id'' - ''helper'' - ''creation_key'')' || case p_scope when 'buyer' then ' || jsonb_build_object(''messages'', (select jsonb_agg(jsonb_build_object(''desk'', m.by_desk, ''body'', m.body, ''at'', m.at) order by m.message_id) from engine.help_message m where m.request_id = h.request_id and not m.internal))' else '' end || ' from engine.help_request h where h.installation_id = $1' || case p_scope when 'buyer' then ' and h.account_id = $2' else '' end
    when 'questions' then 'select q.question_id::text, engine.camel(to_jsonb(q) - ''account_id'') from engine.question q join engine.listing l using (listing_id) where l.installation_id = $1' || case p_scope when 'buyer' then ' and q.account_id = $2' when 'seller' then ' and l.membership_id in ' || s.mine else '' end
    when 'digitalGoods' then 'select d.listing_id::text, engine.camel(to_jsonb(d)) || jsonb_build_object(''files'', coalesce((select jsonb_agg(jsonb_build_object(''name'', f.name, ''mime'', f.mime, ''size'', f.size, ''sha256'', f.sha256, ''content'', encode(f.content, ''base64'')) order by f.name) from engine.digital_file f where f.listing_id = d.listing_id), ''[]'')) from engine.digital_item d join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'digitalKeys' then 'select k.key_id::text, engine.camel(to_jsonb(k)) from engine.digital_key k join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'rentals' then 'select h.order_id::text, engine.camel(to_jsonb(h)) from engine.rental h join engine.trade_order o using (order_id) where o.installation_id = $1' || case p_scope when 'seller' then ' and o.membership_id in ' || s.mine when 'buyer' then ' and o.buyer_account = $2' else '' end
    when 'memberPlans' then 'select p.plan_id::text, engine.camel(to_jsonb(p)) from engine.member_plan p where p.installation_id = $1' || case p_scope when 'seller' then ' and p.membership_id in ' || s.mine else '' end
    when 'planMembers' then 'select m.member_id::text, engine.camel(to_jsonb(m) - ''account_id'') || jsonb_build_object(''buyer'', engine.export_label($5, m.account_id)) from engine.member m join engine.member_plan p using (plan_id) where p.membership_id in ' || s.mine
    when 'memberships' then 'select m.member_id::text, engine.camel(to_jsonb(m) - ''account_id'') || jsonb_build_object(''plan'', p.name) from engine.member m join engine.member_plan p using (plan_id) where p.installation_id = $1 and m.account_id = $2'
    when 'repeatOrders' then 'select r.repeat_id::text, engine.camel(to_jsonb(r) - ''account_id'') from engine.repeat_order r where r.installation_id = $1 and r.account_id = $2'
    when 'savedSearches' then 'select v.saved_id::text, engine.camel(to_jsonb(v) - ''account_id'') from engine.saved_search v where v.installation_id = $1 and v.account_id = $2'
    when 'requestAnswers' then 'select a.subject_id::text, jsonb_build_object(''requirementId'', a.subject_id, ''answers'', a.answers) from engine.field_answer a join engine.buyer_requirement r on r.requirement_id = a.subject_id where a.installation_id = $1 and r.buyer_account = $2'
    when 'quotationHistory' then 'select lpad(h.entry_id::text, 20, ''0''), engine.camel(to_jsonb(h)) from engine.quotation_history h join engine.quotation q using (quotation_id) where q.membership_id in ' || s.mine
    when 'agreements' then 'select a.agreement_id::text, engine.agreement_json(a) from engine.supply_agreement a where a.membership_id in ' || s.mine
    when 'teams' then 'select t.team_id::text, engine.camel(to_jsonb(t) - ''created_by'') from engine.buying_team t where t.team_id in ' || s.teams
    when 'teamBudgets' then 'select b.budget_id::text, engine.camel(to_jsonb(b)) from engine.buying_budget b where b.team_id in ' || s.teams
    when 'teamRequests' then 'select x.requisition_id::text, engine.camel(to_jsonb(x) - ''requester'' - ''creation_key'') || jsonb_build_object(''history'', (select jsonb_agg(jsonb_build_object(''action'', e.action, ''amountMinor'', e.amount_minor, ''note'', e.note, ''at'', e.at) order by e.event_id) from engine.requisition_event e where e.requisition_id = x.requisition_id)) from engine.requisition x where x.team_id in ' || s.teams
    when 'teamAgreements' then 'select a.agreement_id::text, engine.agreement_json(a) from engine.supply_agreement a where a.team_id in ' || s.teams
    when 'purchaseOrders' then 'select p.order_id::text, p.document || jsonb_build_object(''orderId'', p.order_id) from engine.purchase_order p where p.team_id in ' || s.teams end from s
$$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_help', 'voiceup_engine_market_ask_help', 'voiceup_engine_market_help_messages', 'voiceup_engine_market_help_step', 'voiceup_engine_market_help_settings', 'voiceup_engine_market_questions', 'voiceup_engine_market_ask', 'voiceup_engine_market_answer'])) or (n.nspname = 'engine' and p.proname in ('help_json', 'my_help', 'export_sections', 'export_extra')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname = 'voiceup_engine_market_questions' then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
