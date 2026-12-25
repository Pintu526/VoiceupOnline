-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): words a marketplace does not allow or wants to look at (such as claims of healing), files that show what is wrong with an order, what many people
-- look at and buy now, reminders for things left in the basket (only for people who agreed to offers), reports that come by themselves, and requests
-- for quotations that repeat. Extends 20261224185000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.word_rule (rule_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, words text[] not null check (cardinality(words) between 1 and 200), what text not null check (what in ('refuse', 'look')), says text not null default '' check (char_length(says) <= 300), at timestamptz not null default now());
create index word_rule_idx on engine.word_rule (installation_id);
create table engine.word_flag (listing_id uuid primary key references engine.listing(listing_id) on delete cascade, words text[] not null, at timestamptz not null default now());
create table engine.case_file (file_id uuid primary key default gen_random_uuid(), order_id uuid not null references engine.trade_order(order_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, side text not null check (side in ('buyer', 'seller', 'operator')), name text not null check (char_length(btrim(name)) between 1 and 120), mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')), size integer not null check (size between 1 and 1048576), content bytea not null, at timestamptz not null default now());
create index case_file_idx on engine.case_file (order_id, at);
create table engine.basket_setting (installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, after_hours integer not null check (after_hours between 2 and 336));
create table engine.basket_told (installation_id uuid not null references engine.marketplace(installation_id) on delete cascade, account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade, at timestamptz not null default now(), primary key (installation_id, account_id));
create table engine.report_time (report_id uuid primary key references engine.saved_report(report_id) on delete cascade, every text not null check (every in ('day', 'week', 'month')), next_at timestamptz not null);
create table engine.request_repeat (requirement_id uuid primary key references engine.buyer_requirement(requirement_id) on delete restrict, every_days integer not null check (every_days between 7 and 366), next_on date not null, times_left integer not null check (times_left between 0 and 60), last_id uuid references engine.buyer_requirement(requirement_id) on delete restrict);
do $$ declare t text; r text; begin
  foreach t in array array['word_rule', 'word_flag', 'case_file', 'basket_setting', 'basket_told', 'report_time', 'request_repeat'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
-- ---------------------------------------------------------------- words
/* Which of these words stand in the text as whole words. Letters of every script count as letters. */
create function engine.words_in(p_text text, p_words text[]) returns text[] language sql immutable set search_path = pg_catalog as $$
  select coalesce(array_agg(distinct w order by w), '{}') from unnest(p_words) w where (' ' || regexp_replace(lower(coalesce(p_text, '')), '[[:space:][:punct:]।॥]+', ' ', 'g') || ' ') like '% ' || replace(replace(regexp_replace(lower(btrim(w)), '[[:space:][:punct:]।॥]+', ' ', 'g'), '%', ''), '_', '') || ' %'
$$;
create function engine.word_check() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare v_listing uuid; v_inst uuid; v_text text; r engine.word_rule; v text[]; v_look text[] := '{}';
begin
  if tg_table_name = 'listing' then v_listing := new.listing_id; v_inst := new.installation_id; v_text := new.title || ' ' || new.description; else v_listing := new.listing_id; select installation_id into v_inst from engine.listing where listing_id = new.listing_id; v_text := (select string_agg(coalesce(e.value ->> 'title', '') || ' ' || coalesce(e.value ->> 'description', ''), ' ') from jsonb_each(coalesce(nullif(to_jsonb(new) -> 'waiting', 'null'), nullif(to_jsonb(new) -> 'live', 'null'), '{}')) e where jsonb_typeof(e.value) = 'object'); end if;
  for r in select * from engine.word_rule where installation_id = v_inst order by what desc loop v := engine.words_in(v_text, r.words); if cardinality(v) = 0 then continue; end if; if r.what = 'refuse' then perform engine.fail('422', 'words_not_allowed', array_to_string(v, ', ') || case when r.says = '' then '' else ' · ' || r.says end); end if; v_look := v_look || v; end loop;
  if cardinality(v_look) > 0 then insert into engine.word_flag (listing_id, words) values (v_listing, v_look) on conflict (listing_id) do update set words = excluded.words, at = now(); elsif tg_table_name = 'listing' then delete from engine.word_flag where listing_id = v_listing; end if; return null;
end $$;
create trigger listing_word_check after insert or update of title, description on engine.listing for each row execute function engine.word_check();
create trigger listing_other_word_check after insert or update of waiting, live on engine.listing_words for each row execute function engine.word_check();
create function public.voiceup_engine_market_word_rules(p_installation_id uuid, p_rule_id uuid default null, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v text[];
begin
  if p_input is null then perform engine.require_whole_duty(p_installation_id, 'listings'); else perform engine.require_operator(p_installation_id); end if;
  if p_input ->> 'remove' = 'true' then delete from engine.word_rule where rule_id = p_rule_id and installation_id = p_installation_id; if not found then perform engine.fail('404', 'rule_not_found'); end if;
  elsif p_input is not null then perform engine.only_keys(p_input, array['words', 'what', 'says']); begin select coalesce(array_agg(distinct lower(btrim(x))), '{}') into v from jsonb_array_elements_text(p_input -> 'words') x where char_length(btrim(x)) between 2 and 80 and btrim(regexp_replace(x, '[[:space:][:punct:]।॥]+', ' ', 'g')) <> '';
    if p_rule_id is null then if (select count(*) from engine.word_rule where installation_id = p_installation_id) >= 50 then perform engine.fail('429', 'too_many_rules'); end if; insert into engine.word_rule (installation_id, words, what, says) values (p_installation_id, v, p_input ->> 'what', btrim(coalesce(p_input ->> 'says', '')));
    else update engine.word_rule set words = v, what = p_input ->> 'what', says = btrim(coalesce(p_input ->> 'says', '')), at = now() where rule_id = p_rule_id and installation_id = p_installation_id; if not found then perform engine.fail('404', 'rule_not_found'); end if; end if;
    exception when check_violation or not_null_violation or invalid_parameter_value then perform engine.fail('400', 'invalid_rule'); end; end if;
  if p_input is not null then perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'word_rules_changed', p_input); end if;
  return jsonb_build_object('rules', coalesce((select jsonb_agg(jsonb_build_object('ruleId', rule_id, 'words', to_jsonb(words), 'what', what, 'says', says) order by at) from engine.word_rule where installation_id = p_installation_id), '[]'),
    'flags', coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'words', to_jsonb(f.words), 'status', l.status) order by f.at desc) from engine.word_flag f join engine.listing l using (listing_id) where l.installation_id = p_installation_id and l.status in ('pending', 'published')), '[]'),
    -- Goods that were there before a rule was made: shown, never changed behind the seller's back.
    'found', coalesce((select jsonb_agg(jsonb_build_object('listingId', listing_id, 'title', title, 'words', w)) from (select l.listing_id, l.title, (select jsonb_agg(distinct x) from engine.word_rule r, unnest(engine.words_in(l.title || ' ' || l.description, r.words)) x where r.installation_id = p_installation_id and r.what = 'refuse') w from engine.listing l where l.installation_id = p_installation_id and l.status = 'published' order by l.updated_at desc limit 2000) z where w is not null), '[]'));
end $$;
-- ---------------------------------------------------------------- what shows that something is wrong
create function public.voiceup_engine_market_case_files(p_order_id uuid, p_input jsonb default null, p_file_id uuid default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order; v_side text; v bytea;
begin
  select * into o from engine.trade_order where order_id = p_order_id for share; v_side := engine.order_side(o); if o.order_id is null or v_side is null then perform engine.fail('404', 'order_not_found'); end if;
  if p_file_id is not null then return (select jsonb_build_object('name', name, 'mime', mime, 'content', encode(content, 'base64')) from engine.case_file where order_id = p_order_id and file_id = p_file_id); end if;
  if p_input is not null then perform engine.only_keys(p_input, array['name', 'mime', 'content']);
    if not exists (select 1 from engine.return_request where order_id = p_order_id and status in ('requested', 'approved')) and not exists (select 1 from engine.dispute where order_id = p_order_id and status = 'open') then perform engine.fail('422', 'no_open_case'); end if;
    if length(coalesce(p_input ->> 'content', '')) > 1440000 then perform engine.fail('413', 'file_too_large'); end if; begin v := decode(p_input ->> 'content', 'base64'); exception when others then perform engine.fail('400', 'invalid_file'); end; if not engine.bytes_are(p_input ->> 'mime', v) then perform engine.fail('400', 'invalid_file'); end if;
    if (select count(*) from engine.case_file where order_id = p_order_id and side = v_side) >= 10 then perform engine.fail('429', 'too_many_files'); end if;
    begin insert into engine.case_file (order_id, account_id, side, name, mime, size, content) values (p_order_id, engine.actor_account(auth.uid()), v_side, btrim(p_input ->> 'name'), p_input ->> 'mime', length(v), v); exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_file'); end; end if;
  return jsonb_build_object('mayAdd', exists (select 1 from engine.return_request where order_id = p_order_id and status in ('requested', 'approved')) or exists (select 1 from engine.dispute where order_id = p_order_id and status = 'open'), 'files', coalesce((select jsonb_agg(jsonb_build_object('fileId', file_id, 'name', name, 'side', side, 'at', at) order by at) from engine.case_file where order_id = p_order_id), '[]'));
end $$;
-- ---------------------------------------------------------------- what is wanted now
create function public.voiceup_engine_market_trending(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  with n as (select listing_id, sum(p) p from (select o.listing_id, 5 * count(distinct o.buyer_account) p from engine.trade_order o where o.installation_id = p_installation_id and o.status <> 'cancelled' and o.created_at > now() - interval '14 days' group by 1 union all select c.subject::uuid, least(sum(c.n), 200) from engine.visit_count c where c.installation_id = p_installation_id and c.kind = 'look' and c.day > current_date - 14 group by 1) x group by 1)
  select case when engine.marketplace_live(p_installation_id) then coalesce((select jsonb_agg(jsonb_build_object('listingId', listing_id, 'title', title, 'priceMinor', price_minor, 'currency', currency, 'kind', kind) order by p desc, title) from (select l.listing_id, l.title, l.price_minor, l.currency, l.kind, n.p from n join engine.listing l using (listing_id) where l.installation_id = p_installation_id and l.status = 'published' and (l.stock is null or l.stock > 0) and n.p >= 5 and not exists (select 1 from engine.seller_pause z where z.membership_id = l.membership_id) order by n.p desc, l.title limit 6) y), '[]') else '[]' end
$$;
-- ---------------------------------------------------------------- things that come by themselves
create function public.voiceup_engine_market_basket_reminder(p_installation_id uuid, p_after_hours integer default null, p_change boolean default false) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  if p_change then if p_after_hours is null then delete from engine.basket_setting where installation_id = p_installation_id; else begin insert into engine.basket_setting values (p_installation_id, p_after_hours) on conflict (installation_id) do update set after_hours = excluded.after_hours; exception when check_violation then perform engine.fail('400', 'invalid_hours'); end; end if; end if;
  return jsonb_build_object('afterHours', (select after_hours from engine.basket_setting where installation_id = p_installation_id), 'waiting', (select count(distinct account_id) from engine.cart_item where installation_id = p_installation_id and added_at < now() - interval '1 day'), 'reminded', (select count(*) from engine.basket_told where installation_id = p_installation_id and at > now() - interval '30 days'));
end $$;
create function public.voiceup_engine_market_report_time(p_report_id uuid, p_every text default null, p_change boolean default false) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not exists (select 1 from engine.saved_report where report_id = p_report_id and account_id = engine.actor_account(auth.uid())) then perform engine.fail('404', 'report_not_found'); end if;
  if p_change then if p_every is null then delete from engine.report_time where report_id = p_report_id; else begin insert into engine.report_time values (p_report_id, p_every, engine.report_next(p_every)) on conflict (report_id) do update set every = excluded.every, next_at = excluded.next_at; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_time'); end; end if; end if;
  return coalesce((select jsonb_build_object('every', every, 'nextAt', next_at) from engine.report_time where report_id = p_report_id), '{"every": null}');
end $$;
/* Eight in the morning, Indian time: tomorrow, next Monday or the first of the next month. */
create function engine.report_next(p_every text) returns timestamptz language sql stable set search_path = pg_catalog as $$ select (case p_every when 'day' then (now() at time zone 'Asia/Kolkata')::date + 1 when 'week' then date_trunc('week', now() at time zone 'Asia/Kolkata')::date + 7 when 'month' then (date_trunc('month', now() at time zone 'Asia/Kolkata') + interval '1 month')::date end + time '08:00') at time zone 'Asia/Kolkata' $$;
create function public.voiceup_engine_market_repeat_request(p_requirement_id uuid, p_every_days integer default null, p_times integer default null, p_change boolean default false) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement;
begin
  select * into r from engine.buyer_requirement where requirement_id = p_requirement_id and buyer_account = engine.actor_account(auth.uid()) for update; if not found then perform engine.fail('404', 'requirement_not_found'); end if;
  if p_change then if p_every_days is null then delete from engine.request_repeat where requirement_id = p_requirement_id; else begin insert into engine.request_repeat (requirement_id, every_days, next_on, times_left) values (p_requirement_id, p_every_days, (r.created_at at time zone 'Asia/Kolkata')::date + p_every_days * greatest(1, ceil(((now() at time zone 'Asia/Kolkata')::date - (r.created_at at time zone 'Asia/Kolkata')::date + 1)::numeric / p_every_days)::integer), p_times) on conflict (requirement_id) do update set every_days = excluded.every_days, next_on = excluded.next_on, times_left = excluded.times_left; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_repeat'); end; end if; end if;
  return coalesce((select jsonb_build_object('everyDays', every_days, 'nextOn', next_on, 'timesLeft', times_left) from engine.request_repeat where requirement_id = p_requirement_id), '{"everyDays": null}');
end $$;
create function engine.own_time_tick(p_limit integer) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare r record; f jsonb; v_id uuid; n_basket integer := 0; n_report integer := 0; n_request integer := 0; n_failed integer := 0; v_now numeric; v_before numeric;
begin
  -- Only people who said yes to offers, at most once in seven days, and nothing that is sold out.
  for r in select c.installation_id, c.account_id, count(*) n, min(l.title) title from engine.cart_item c join engine.basket_setting s using (installation_id) join engine.listing l using (listing_id) join engine.person_choice p on p.installation_id = c.installation_id and p.account_id = c.account_id and p.offers left join engine.basket_told t on t.installation_id = c.installation_id and t.account_id = c.account_id
      where l.status = 'published' and (l.stock is null or l.stock > 0) and (t.at is null or t.at < now() - interval '7 days') and engine.marketplace_live(c.installation_id) group by 1, 2, s.after_hours having max(c.added_at) < now() - make_interval(hours => s.after_hours) and max(c.added_at) > now() - interval '30 days' limit p_limit loop
    insert into engine.basket_told values (r.installation_id, r.account_id, now()) on conflict (installation_id, account_id) do update set at = now(); insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (r.account_id, r.installation_id, 'offer_basket', r.installation_id, left(r.title || case when r.n > 1 then ' +' || (r.n - 1) else '' end, 160)); n_basket := n_basket + 1; end loop;
  for r in select q.*, t.every, t.next_at from engine.report_time t join engine.saved_report q using (report_id) where t.next_at <= now() order by t.next_at limit p_limit for update of t skip locked loop
    begin
      update engine.report_time set next_at = engine.report_next(r.every) where report_id = r.report_id;
      -- Whoever left, or lost the duty, gets no more figures.
      if r.own and not exists (select 1 from engine.membership m where m.installation_id = r.installation_id and m.account_id = r.account_id and m.status = 'active' and m.role_key <> 'installation-admin') or not r.own and not exists (select 1 from engine.membership m where m.installation_id = r.installation_id and m.account_id = r.account_id and m.role_key = 'installation-admin' and m.status = 'active' union all select 1 from engine.staff s join engine.staff_role o using (role_id) where s.installation_id = r.installation_id and s.account_id = r.account_id and s.status = 'active' and 'reports' = any(o.duties)) then delete from engine.report_time where report_id = r.report_id; continue; end if;
      f := engine.figure(r.installation_id, case when r.own then (select m.membership_id from engine.membership m where m.installation_id = r.installation_id and m.account_id = r.account_id and m.status = 'active' and m.role_key <> 'installation-admin' order by m.created_at limit 1) end, engine.figure_ask(r.input || '{"compare":true}')); v_now := (f ->> 'total')::numeric; v_before := (f ->> 'before')::numeric;
      insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (r.account_id, r.installation_id, 'figure_report', r.report_id, left(r.name || ': ' || coalesce(case when f ->> 'currency' is not null then f ->> 'currency' || ' ' || to_char(v_now / 100, 'FM999,999,999,990.00') else to_char(v_now, 'FM999,999,999,990.##') end, '–') || case when v_before > 0 then ' (' || to_char(round((v_now - v_before) * 100 / v_before), 'FMSG990') || '%)' else '' end, 160)); n_report := n_report + 1;
    exception when others then n_failed := n_failed + 1; end; end loop;
  for r in select q.*, t.every_days, t.times_left from engine.request_repeat t join engine.buyer_requirement q using (requirement_id) where t.next_on <= (now() at time zone 'Asia/Kolkata')::date and t.times_left > 0 order by t.next_on limit p_limit for update of t skip locked loop
    begin
      if not engine.marketplace_live(r.installation_id) or not engine.part_on(r.installation_id, 'requests') then continue; end if;
      insert into engine.buyer_requirement (installation_id, buyer_account, title, details, category, territory, quantity, budget_minor, share_budget, currency, needed_by, expires_at, creation_key) values (r.installation_id, r.buyer_account, r.title, r.details, r.category, r.territory, r.quantity, r.budget_minor, r.share_budget, r.currency, case when r.needed_by is not null then (now() at time zone 'Asia/Kolkata')::date + (r.needed_by - (r.created_at at time zone 'Asia/Kolkata')::date) end, now() + (r.expires_at - r.created_at), 'repeat-' || r.requirement_id || '-' || r.times_left) returning requirement_id into v_id;
      insert into engine.field_answer (subject_id, entity, installation_id, answers) select v_id, entity, installation_id, answers from engine.field_answer where subject_id = r.requirement_id;
      update engine.request_repeat set times_left = times_left - 1, next_on = next_on + every_days * greatest(1, ceil(((now() at time zone 'Asia/Kolkata')::date - next_on + 1)::numeric / every_days)::integer), last_id = v_id where requirement_id = r.requirement_id;
      insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (r.buyer_account, r.installation_id, 'request_repeated', v_id, left(r.title, 160)); n_request := n_request + 1;
    exception when others then n_failed := n_failed + 1; end; end loop;
  return jsonb_build_object('baskets', n_basket, 'reports', n_report, 'requests', n_request, 'failed', n_failed);
end $$;
create or replace function engine.message_tidy() returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare a integer; b integer;
begin
  delete from engine.message_out where finished_at < now() - interval '90 days'; get diagnostics a = row_count; update engine.ai_run set status = 'failed', problem = 'no_answer', cost_minor = estimate_minor, finished_at = now() where status = 'asked' and at < now() - interval '15 minutes'; get diagnostics b = row_count; return jsonb_build_object('removed', a, 'closed', b, 'freeTimes', engine.slot_tick()) || engine.own_time_tick(200);
end $$;
-- ---------------------------------------------------------------- records leave with an export; a design brings its rules
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports', 'customerNotes', 'makerClaims', 'messageSetting', 'messagesSent', 'helperUses', 'remarks', 'layout', 'helpPages', 'helpFiles', 'serviceNotes', 'supportAsked', 'wordRules', 'caseFiles'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges', 'myCustomerNotes', 'team', 'counterSales'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests', 'messageChoices', 'myHelpFiles', 'waitingFor', 'myCaseFiles', 'repeatingRequests'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
    when 'wordRules' then 'select r.rule_id::text, engine.camel(to_jsonb(r)) from engine.word_rule r where r.installation_id = $1'
    when 'caseFiles' then 'select f.file_id::text, engine.camel(to_jsonb(f) - ''content'' - ''account_id'') from engine.case_file f join engine.trade_order o using (order_id) where o.installation_id = $1'
    when 'myCaseFiles' then 'select f.file_id::text, engine.camel(to_jsonb(f) - ''content'' - ''account_id'') || jsonb_build_object(''content'', encode(f.content, ''base64'')) from engine.case_file f join engine.trade_order o using (order_id) where o.installation_id = $1 and f.account_id = $2'
    when 'repeatingRequests' then 'select t.requirement_id::text, engine.camel(to_jsonb(t)) from engine.request_repeat t join engine.buyer_requirement q using (requirement_id) where q.installation_id = $1 and q.buyer_account = $2'
    when 'helpPages' then 'select a.article_id::text, engine.camel(to_jsonb(a)) from engine.help_article a where a.installation_id = $1'
    when 'helpFiles' then 'select f.file_id::text, engine.camel(to_jsonb(f) - ''content'' - ''account_id'') from engine.help_file f join engine.help_request q using (request_id) where q.installation_id = $1'
    when 'myHelpFiles' then 'select f.file_id::text, engine.camel(to_jsonb(f) - ''content'' - ''account_id'') || jsonb_build_object(''content'', encode(f.content, ''base64'')) from engine.help_file f join engine.help_request q using (request_id) where q.installation_id = $1 and q.account_id = $2'
    when 'serviceNotes' then 'select n.note_id::text, engine.camel(to_jsonb(n) - ''created_by'') from engine.service_note n where n.installation_id = $1'
    when 'supportAsked' then 'select r.request_id::text, jsonb_build_object(''title'', r.title, ''status'', r.status, ''at'', r.at, ''messages'', (select jsonb_agg(jsonb_build_object(''desk'', m.by_desk, ''body'', m.body, ''at'', m.at) order by m.message_id) from engine.desk_message m where m.request_id = r.request_id)) from engine.desk_request r where r.installation_id = $1'
    when 'team' then 'select l.helper_id::text, jsonb_build_object(''email'', l.email, ''duties'', l.duties, ''status'', l.status, ''at'', l.at) from engine.seller_helper l join engine.participant_profile p using (membership_id) where p.installation_id = $1' || s.mine
    when 'counterSales' then 'select l.sale_id::text, engine.camel(to_jsonb(l) - ''sold_by'' - ''creation_key'') from engine.counter_sale l where l.installation_id = $1' || s.mine
    when 'waitingFor' then 'select w.listing_id::text || w.day, jsonb_build_object(''title'', l.title, ''day'', w.day) from engine.slot_wait w join engine.listing l using (listing_id) where l.installation_id = $1 and w.account_id = $2'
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
declare v_kinds text[] := array['pageImages', 'look', 'collections', 'records', 'pages', 'forms', 'manufacturers', 'products', 'synonyms', 'workflows', 'memberPlans', 'plans', 'coupons', 'policies', 'helpTopics', 'trustNeeds', 'rewardSetting', 'rewardLevels', 'gifts', 'supplySetting', 'layout', 'helpPages', 'wordRules']; k text; x jsonb; v_old text; v_new text; v_rows jsonb := '[]'; v_wait jsonb; v_next jsonb; v_code text; v_detail text; v_pass integer; v_moved boolean;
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
  when 'wordRules' then
    if exists (select 1 from engine.word_rule where installation_id = p_installation and to_jsonb(words) @> (x -> 'words') and what = x ->> 'what') then return null; end if; perform public.voiceup_engine_market_word_rules(p_installation, null, engine.keys_of(x, array['words', 'what', 'says'])); return 'words';
  when 'helpPages' then
    if exists (select 1 from engine.help_article where installation_id = p_installation and title ->> 'en' = x -> 'title' ->> 'en') then return null; end if; return public.voiceup_engine_market_save_article(p_installation, null, engine.keys_of(x, array['title', 'body', 'topic', 'place', 'live']), null) ->> 'articleId';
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_word_rules', 'voiceup_engine_market_case_files', 'voiceup_engine_market_trending', 'voiceup_engine_market_basket_reminder', 'voiceup_engine_market_report_time', 'voiceup_engine_market_repeat_request']::text[])) or (n.nspname = 'engine' and p.proname = any(array['words_in', 'word_check', 'report_next', 'own_time_tick']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_trending') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
