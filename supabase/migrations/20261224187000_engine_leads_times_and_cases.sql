-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): people who may become customers and what comes next with them, where visitors came from and what that cost, days and hours for delivery with a
-- limit, answer times for cases that move up by themselves, a second look at hidden reviews, wishes people vote on, earlier looks that can come
-- back, figures of a buying team, and what a marketplace earns after its costs. Extends 20261224186000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.lead (lead_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, member uuid references engine.participant_profile(membership_id) on delete restrict, account_id uuid references public.voiceup_accounts(account_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 120), contact text not null default '' check (char_length(contact) <= 200), source text not null default '' check (char_length(source) <= 60), stage text not null default 'new' check (stage in ('new', 'talking', 'offer', 'won', 'lost')), value_minor bigint check (value_minor between 0 and 1000000000000), currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'), note text not null default '' check (char_length(note) <= 2000), next_on date, told_on date, lost_reason text not null default '' check (char_length(lost_reason) <= 200), revision integer not null default 1, moved_at timestamptz not null default now(), at timestamptz not null default now());
create index lead_side_idx on engine.lead (installation_id, member, stage, moved_at desc);
create index lead_next_idx on engine.lead (next_on) where stage not in ('won', 'lost');
create table engine.lead_step (step_id bigint generated always as identity primary key, lead_id uuid not null references engine.lead(lead_id) on delete cascade, stage text not null, by_account uuid not null references public.voiceup_accounts(account_id) on delete restrict, at timestamptz not null default now());
create index lead_step_idx on engine.lead_step (lead_id, step_id);
create table engine.came_from (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, day date not null, source text not null check (source ~ '^[a-z0-9._-]{1,40}$'), campaign text not null default '' check (campaign ~ '^[a-z0-9._-]{0,40}$'), n bigint not null default 0, primary key (installation_id, day, source, campaign));
create table engine.order_from (order_id uuid primary key references engine.trade_order(order_id) on delete restrict, source text not null check (source ~ '^[a-z0-9._-]{1,40}$'), campaign text not null default '' check (campaign ~ '^[a-z0-9._-]{0,40}$'));
create table engine.source_cost (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, source text not null check (source ~ '^[a-z0-9._-]{1,40}$'), month date not null check (extract(day from month) = 1), amount_minor bigint not null check (amount_minor between 0 and 1000000000000), primary key (installation_id, source, month));
create table engine.delivery_time (time_id uuid primary key default gen_random_uuid(), membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, weekday integer not null check (weekday between 0 and 6), starts time not null, ends time not null, most integer not null check (most between 1 and 1000), ahead_hours integer not null check (ahead_hours between 0 and 336), live boolean not null default true, check (ends > starts));
create unique index delivery_time_one on engine.delivery_time (membership_id, weekday, starts) where live;
create table engine.order_time (order_id uuid primary key references engine.trade_order(order_id) on delete restrict, time_id uuid not null references engine.delivery_time(time_id) on delete restrict, day date not null, at timestamptz not null default now());
create index order_time_idx on engine.order_time (time_id, day);
create table engine.case_setting (installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, answer_hours integer not null check (answer_hours between 4 and 240), decide_days integer not null check (decide_days between 1 and 30));
create table engine.case_state (dispute_id uuid primary key references engine.dispute(dispute_id) on delete restrict, kind text check (kind in ('not_arrived', 'broken', 'different', 'quality', 'money', 'other')), answer_by timestamptz, answered_at timestamptz, late_at timestamptz, overdue_at timestamptz);
create table engine.review_appeal (order_id uuid primary key references engine.review(order_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, reason text not null check (char_length(btrim(reason)) between 1 and 1000), status text not null default 'open' check (status in ('open', 'shown', 'kept')), answer text not null default '' check (char_length(answer) <= 1000), at timestamptz not null default now());
create table engine.idea (idea_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, title text not null check (char_length(btrim(title)) between 3 and 160), body text not null default '' check (char_length(body) <= 2000), status text not null default 'new' check (status in ('new', 'planned', 'done', 'no')), answer text not null default '' check (char_length(answer) <= 1000), at timestamptz not null default now());
create index idea_idx on engine.idea (installation_id, at desc);
create table engine.idea_vote (idea_id uuid not null references engine.idea(idea_id) on delete cascade, account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade, primary key (idea_id, account_id));
create table engine.look_version (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, version integer not null, branding jsonb not null, at timestamptz not null default now(), primary key (installation_id, version));
create table engine.saas_cost (cost_id uuid primary key default gen_random_uuid(), business_id uuid not null references engine.saas_business(business_id) on delete restrict, installation_id uuid references engine.marketplace(installation_id) on delete restrict, month date not null check (extract(day from month) = 1), what text not null check (char_length(btrim(what)) between 1 and 80), amount_minor bigint not null check (amount_minor between 1 and 1000000000000), at timestamptz not null default now());
create index saas_cost_idx on engine.saas_cost (business_id, month);
do $$ declare t text; r text; begin
  foreach t in array array['lead', 'lead_step', 'came_from', 'order_from', 'source_cost', 'delivery_time', 'order_time', 'case_setting', 'case_state', 'review_appeal', 'idea', 'idea_vote', 'look_version', 'saas_cost'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
-- ---------------------------------------------------------------- people who may become customers
/* The marketplace's own list (null) or one shop's; a shop's helper needs the duty to talk with buyers. */
create function engine.lead_side(p_installation uuid, p_own boolean) returns uuid language plpgsql stable set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if not p_own then perform engine.require_operator(p_installation); return null; end if;
  v := engine.coupon_member(p_installation); if v is null then perform engine.fail('403', 'selling_role_required'); end if; if not engine.helper_may(v, 'talk') then perform engine.fail('403', 'not_your_duty', 'talk'); end if; return v;
end $$;
/* Fixed rules, shown in words on the screen: how far, how much, how fresh, and whether the next step is overdue. */
create function engine.lead_points(l engine.lead) returns integer language sql stable set search_path = pg_catalog as $$
  select case when l.stage in ('won', 'lost') then null else least(100, case l.stage when 'offer' then 50 when 'talking' then 30 else 10 end + case when l.moved_at > now() - interval '7 days' then 20 when l.moved_at > now() - interval '30 days' then 10 else 0 end + case when coalesce(l.value_minor, 0) >= 10000000 then 20 when coalesce(l.value_minor, 0) >= 1000000 then 10 else 0 end + case when l.next_on >= current_date then 10 else 0 end) end
$$;
create function public.voiceup_engine_market_leads(p_installation_id uuid, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.lead_side(p_installation_id, p_own);
begin
  return (with x as (select l.* from engine.lead l where l.installation_id = p_installation_id and l.member is not distinct from v)
    select jsonb_build_object('stages', (select coalesce(jsonb_object_agg(stage, jsonb_build_object('n', n, 'minor', m)), '{}') from (select stage, count(*) n, coalesce(sum(value_minor) filter (where currency = 'INR'), 0)::bigint m from x group by 1) s),
      'wonOf', (select jsonb_build_object('won', count(*) filter (where stage = 'won'), 'ended', count(*) filter (where stage in ('won', 'lost'))) from x where moved_at > now() - interval '90 days'),
      'leads', coalesce((select jsonb_agg(jsonb_build_object('leadId', y.lead_id, 'name', y.name, 'contact', y.contact, 'source', y.source, 'stage', y.stage, 'valueMinor', y.value_minor, 'currency', y.currency, 'note', y.note, 'nextOn', y.next_on, 'lostReason', y.lost_reason, 'revision', y.revision, 'movedAt', y.moved_at, 'points', engine.lead_points(y::engine.lead), 'bought', y.account_id is not null and exists (select 1 from engine.trade_order o where o.installation_id = p_installation_id and o.buyer_account = y.account_id and o.status <> 'cancelled' and (v is null or o.membership_id = v))) order by y.stage in ('won', 'lost'), engine.lead_points(y::engine.lead) desc, y.moved_at desc)
        from (select * from x order by stage in ('won', 'lost'), moved_at desc limit 300) y), '[]'),
      -- People who asked before buying and are not in the list yet.
      'asked', case when v is null then '[]' else coalesce((select jsonb_agg(jsonb_build_object('enquiryId', e.enquiry_id, 'title', t.title, 'at', e.last_at) order by e.last_at desc) from (select * from engine.enquiry q where q.installation_id = p_installation_id and exists (select 1 from engine.listing i where i.listing_id = q.listing_id and i.membership_id = v) and not exists (select 1 from x where x.account_id = q.account_id) order by q.last_at desc limit 20) e join engine.listing t using (listing_id)), '[]') end));
end $$;
create function public.voiceup_engine_market_save_lead(p_installation_id uuid, p_own boolean, p_lead_id uuid, p_input jsonb, p_expected_revision integer default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.lead_side(p_installation_id, p_own); l engine.lead; e engine.enquiry; v_id uuid;
begin
  perform engine.only_keys(p_input, array['name', 'contact', 'source', 'stage', 'valueMinor', 'note', 'nextOn', 'lostReason', 'enquiryId', 'remove']);
  if p_lead_id is not null then select * into l from engine.lead where lead_id = p_lead_id and installation_id = p_installation_id and member is not distinct from v for update; if not found then perform engine.fail('404', 'lead_not_found'); end if; if l.revision is distinct from p_expected_revision then perform engine.fail('409', 'lead_conflict'); end if; end if;
  if p_input ->> 'remove' = 'true' then if p_lead_id is null then perform engine.fail('400', 'invalid_lead'); end if; delete from engine.lead where lead_id = p_lead_id; perform engine.log_trade(p_installation_id, 'profile', coalesce(v, p_installation_id), 'lead_removed', '{}'); return jsonb_build_object('removed', true); end if;
  if p_lead_id is null and (select count(*) from engine.lead where installation_id = p_installation_id and member is not distinct from v) >= 5000 then perform engine.fail('429', 'too_many_leads'); end if;
  if p_input ? 'enquiryId' then if v is null or p_lead_id is not null then perform engine.fail('400', 'invalid_lead'); end if; select q.* into e from engine.enquiry q join engine.listing i using (listing_id) where q.enquiry_id::text = p_input ->> 'enquiryId' and i.membership_id = v; if not found then perform engine.fail('404', 'enquiry_not_found'); end if; if exists (select 1 from engine.lead where installation_id = p_installation_id and member = v and account_id = e.account_id) then perform engine.fail('409', 'lead_exists'); end if; end if;
  begin
    if p_lead_id is null then insert into engine.lead (installation_id, member, account_id, name, contact, source, stage, value_minor, note, next_on, lost_reason) values (p_installation_id, v, e.account_id, btrim(p_input ->> 'name'), btrim(coalesce(p_input ->> 'contact', '')), btrim(coalesce(p_input ->> 'source', case when e.enquiry_id is not null then 'question' else '' end)), coalesce(p_input ->> 'stage', 'new'), (p_input ->> 'valueMinor')::bigint, coalesce(p_input ->> 'note', ''), (p_input ->> 'nextOn')::date, btrim(coalesce(p_input ->> 'lostReason', ''))) returning lead_id into v_id;
    else v_id := p_lead_id; update engine.lead set name = btrim(coalesce(p_input ->> 'name', name)), contact = btrim(coalesce(p_input ->> 'contact', contact)), source = btrim(coalesce(p_input ->> 'source', source)), stage = coalesce(p_input ->> 'stage', stage), value_minor = case when p_input ? 'valueMinor' then (p_input ->> 'valueMinor')::bigint else value_minor end, note = coalesce(p_input ->> 'note', note), next_on = case when p_input ? 'nextOn' then (p_input ->> 'nextOn')::date else next_on end, lost_reason = btrim(coalesce(p_input ->> 'lostReason', lost_reason)), told_on = case when p_input ? 'nextOn' then null else told_on end, moved_at = case when coalesce(p_input ->> 'stage', stage) <> stage then now() else moved_at end, revision = revision + 1 where lead_id = p_lead_id; end if;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format then perform engine.fail('400', 'invalid_lead'); end;
  if p_lead_id is null or coalesce(p_input ->> 'stage', l.stage) <> l.stage then insert into engine.lead_step (lead_id, stage, by_account) select v_id, stage, engine.actor_account(auth.uid()) from engine.lead where lead_id = v_id; end if;
  perform engine.log_trade(p_installation_id, 'profile', coalesce(v, p_installation_id), 'lead_saved', '{}'); return jsonb_build_object('leadId', v_id);
end $$;
-- ---------------------------------------------------------------- where people came from
create function engine.source_word(p text) returns text language sql immutable set search_path = pg_catalog as $$ select left(btrim(regexp_replace(lower(btrim(coalesce(p, ''))), '[^a-z0-9._-]+', '-', 'g'), '-'), 40) $$;
create function public.voiceup_engine_market_came_from(p_installation_id uuid, p_source text, p_campaign text default '') returns void language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s text := engine.source_word(p_source); v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if s = '' or not engine.marketplace_live(p_installation_id) or not exists (select 1 from engine.marketplace where installation_id = p_installation_id) then return; end if;
  -- A number per day and word. No person, address or device; and a stranger cannot fill the table with words.
  if (select count(*) from engine.came_from where installation_id = p_installation_id and day = v_day) >= 200 and not exists (select 1 from engine.came_from where installation_id = p_installation_id and day = v_day and source = s and campaign = engine.source_word(p_campaign)) then return; end if;
  insert into engine.came_from values (p_installation_id, v_day, s, engine.source_word(p_campaign), 1) on conflict (installation_id, day, source, campaign) do update set n = engine.came_from.n + 1;
end $$;
create function public.voiceup_engine_market_order_from(p_order_ids uuid[], p_source text, p_campaign text default '') returns void language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s text := engine.source_word(p_source);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if; if s = '' or coalesce(cardinality(p_order_ids), 0) not between 1 and 50 then return; end if;
  insert into engine.order_from select order_id, s, engine.source_word(p_campaign) from engine.trade_order where order_id = any(p_order_ids) and buyer_account = engine.actor_account(auth.uid()) and created_at > now() - interval '30 minutes' on conflict do nothing;
end $$;
create function public.voiceup_engine_market_sources(p_installation_id uuid, p_days integer default 30, p_cost jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if p_cost is null then perform engine.require_whole_duty(p_installation_id, 'reports'); else perform engine.require_operator(p_installation_id); end if; if p_days is null or p_days not between 1 and 366 then perform engine.fail('400', 'invalid_filter'); end if;
  if p_cost is not null then perform engine.only_keys(p_cost, array['source', 'month', 'amountMinor']); begin insert into engine.source_cost values (p_installation_id, engine.source_word(p_cost ->> 'source'), date_trunc('month', (p_cost ->> 'month')::date)::date, (p_cost ->> 'amountMinor')::bigint) on conflict (installation_id, source, month) do update set amount_minor = excluded.amount_minor; exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format then perform engine.fail('400', 'invalid_cost'); end; perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'source_cost', p_cost); end if;
  return (with d as (select ((now() at time zone 'Asia/Kolkata')::date - p_days + 1) f), v as (select source, sum(n) n from engine.came_from, d where installation_id = p_installation_id and day >= f group by 1),
    o as (select w.source, count(*) n, coalesce(sum(t.amount_minor) filter (where t.currency = 'INR'), 0)::bigint m, count(distinct t.buyer_account) filter (where not exists (select 1 from engine.trade_order e where e.installation_id = t.installation_id and e.buyer_account = t.buyer_account and e.created_at < t.created_at and e.status <> 'cancelled')) fresh from engine.order_from w join engine.trade_order t using (order_id), d where t.installation_id = p_installation_id and t.status <> 'cancelled' and t.created_at >= (f at time zone 'Asia/Kolkata') group by 1),
    -- A month's cost counts for the days of it that lie in the period.
    k as (select source, sum(amount_minor * greatest(0, least((now() at time zone 'Asia/Kolkata')::date, (month + interval '1 month')::date - 1) - greatest(f, month) + 1) / extract(day from month + interval '1 month' - interval '1 day'))::bigint m from engine.source_cost, d where installation_id = p_installation_id group by 1)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('source', source, 'visits', coalesce(v.n, 0), 'orders', coalesce(o.n, 0), 'salesMinor', coalesce(o.m, 0), 'newBuyers', coalesce(o.fresh, 0), 'costMinor', coalesce(k.m, 0), 'perBuyerMinor', case when o.fresh > 0 and k.m > 0 then k.m / o.fresh end) order by coalesce(o.m, 0) desc, coalesce(v.n, 0) desc), '[]')) from v full join o using (source) full join k using (source) where coalesce(v.n, 0) + coalesce(o.n, 0) + coalesce(k.m, 0) > 0);
end $$;
-- ---------------------------------------------------------------- days and hours for delivery
create function public.voiceup_engine_market_delivery_times(p_installation_id uuid, p_times jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if; if v is null then perform engine.fail('403', 'selling_role_required'); end if; if p_times is not null and not engine.helper_may(v, 'orders') then perform engine.fail('403', 'not_your_duty', 'orders'); end if;
  if p_times is not null then
    if jsonb_typeof(p_times) <> 'array' or jsonb_array_length(p_times) > 42 then perform engine.fail('400', 'invalid_times'); end if;
    -- What buyers already chose stays; a time that is taken away is only not offered any more.
    update engine.delivery_time set live = false where membership_id = v and live;
    begin insert into engine.delivery_time (membership_id, weekday, starts, ends, most, ahead_hours) select v, (x ->> 'weekday')::integer, (x ->> 'starts')::time, (x ->> 'ends')::time, (x ->> 'most')::integer, (x ->> 'aheadHours')::integer from jsonb_array_elements(p_times) x;
    exception when check_violation or not_null_violation or unique_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format then perform engine.fail('400', 'invalid_times'); end;
    perform engine.log_trade(p_installation_id, 'profile', v, 'delivery_times', '{}'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('weekday', weekday, 'starts', to_char(starts, 'HH24:MI'), 'ends', to_char(ends, 'HH24:MI'), 'most', most, 'aheadHours', ahead_hours) order by weekday, starts) from engine.delivery_time where membership_id = v and live), '[]');
end $$;
create function public.voiceup_engine_market_order_time(p_order_id uuid, p_time_id uuid default null, p_day date default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order; v_side text; t engine.delivery_time; v_open boolean; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into o from engine.trade_order where order_id = p_order_id; v_side := engine.order_side(o); if o.order_id is null or v_side is null then perform engine.fail('404', 'order_not_found'); end if;
  v_open := o.status in ('placed', 'accepted') and exists (select 1 from engine.order_detail where order_id = p_order_id and method = 'delivery') and not exists (select 1 from engine.parcel where order_id = p_order_id and status not in ('cancelled', 'packed'));
  if p_time_id is not null then
    if v_side <> 'buyer' then perform engine.fail('403', 'not_your_step', v_side); end if; if not v_open then perform engine.fail('422', 'time_not_possible'); end if;
    select * into t from engine.delivery_time where time_id = p_time_id and membership_id = o.membership_id and live for update; if not found then perform engine.fail('404', 'time_not_found'); end if;
    if p_day is null or p_day < v_today or p_day > v_today + 30 or extract(dow from p_day)::integer <> t.weekday or (p_day + t.starts) at time zone 'Asia/Kolkata' < now() + make_interval(hours => t.ahead_hours) then perform engine.fail('422', 'time_not_possible'); end if;
    if (select count(*) from engine.order_time x join engine.trade_order q using (order_id) where x.time_id = p_time_id and x.day = p_day and x.order_id <> p_order_id and q.status <> 'cancelled') >= t.most then perform engine.fail('409', 'time_full'); end if;
    insert into engine.order_time values (p_order_id, p_time_id, p_day, now()) on conflict (order_id) do update set time_id = excluded.time_id, day = excluded.day, at = now();
    perform engine.tell(engine.member_account(o.membership_id), o.installation_id, 'order_time_chosen', p_order_id, o.title); perform engine.log_trade(o.installation_id, 'order', p_order_id, 'time_chosen', jsonb_build_object('day', p_day)); end if;
  return jsonb_build_object('chosen', (select jsonb_build_object('day', x.day, 'starts', to_char(d.starts, 'HH24:MI'), 'ends', to_char(d.ends, 'HH24:MI')) from engine.order_time x join engine.delivery_time d using (time_id) where x.order_id = p_order_id),
    'free', case when v_open and v_side = 'buyer' then coalesce((select jsonb_agg(jsonb_build_object('timeId', z.time_id, 'day', z.day, 'starts', to_char(z.starts, 'HH24:MI'), 'ends', to_char(z.ends, 'HH24:MI')) order by z.day, z.starts) from (select d.*, g::date as day from generate_series(v_today, v_today + 13, interval '1 day') g join engine.delivery_time d on d.weekday = extract(dow from g)::integer where d.membership_id = o.membership_id and d.live and (g::date + d.starts) at time zone 'Asia/Kolkata' >= now() + make_interval(hours => d.ahead_hours) and (select count(*) from engine.order_time x join engine.trade_order q using (order_id) where x.time_id = d.time_id and x.day = g::date and x.order_id <> p_order_id and q.status <> 'cancelled') < d.most order by g, d.starts limit 40) z), '[]') else '[]' end);
end $$;
-- ---------------------------------------------------------------- cases that move up by themselves
create function engine.case_opened() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare s engine.case_setting;
begin
  select c.* into s from engine.case_setting c join engine.trade_order o using (installation_id) where o.order_id = new.order_id;
  if found then new.due_at := now() + make_interval(hours => s.answer_hours, days => s.decide_days); end if; return new;
end $$;
create trigger dispute_time before insert on engine.dispute for each row execute function engine.case_opened();
create function engine.case_started() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin insert into engine.case_state (dispute_id, answer_by) select new.dispute_id, now() + make_interval(hours => s.answer_hours) from (select 1) one left join (select c.answer_hours from engine.case_setting c join engine.trade_order o using (installation_id) where o.order_id = new.order_id) s on true; return null; end $$;
create trigger dispute_state after insert on engine.dispute for each row execute function engine.case_started();
/* The other side has answered once it writes in the order. */
create function engine.case_answered() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin update engine.case_state s set answered_at = now() from engine.dispute d where d.dispute_id = s.dispute_id and d.order_id = new.order_id and d.status = 'open' and s.answered_at is null and new.side in ('buyer', 'seller') and new.side <> d.opened_by; return null; end $$;
create trigger message_answers_case after insert on engine.trade_message for each row execute function engine.case_answered();
create function public.voiceup_engine_market_case_state(p_order_id uuid, p_kind text default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order; v_side text; d engine.dispute; s engine.case_state;
begin
  select * into o from engine.trade_order where order_id = p_order_id; v_side := engine.order_side(o); if o.order_id is null or v_side is null then perform engine.fail('404', 'order_not_found'); end if;
  select * into d from engine.dispute where order_id = p_order_id order by created_at desc limit 1; if not found then return '{"open": false}'; end if;
  if p_kind is not null then if d.status <> 'open' or v_side not in (d.opened_by, 'operator') then perform engine.fail('403', 'not_your_step', v_side); end if; begin insert into engine.case_state (dispute_id, kind) values (d.dispute_id, p_kind) on conflict (dispute_id) do update set kind = excluded.kind; exception when check_violation then perform engine.fail('400', 'invalid_kind'); end; perform engine.log_trade(o.installation_id, 'order', p_order_id, 'case_kind', jsonb_build_object('kind', p_kind)); end if;
  select * into s from engine.case_state where dispute_id = d.dispute_id;
  return jsonb_build_object('open', d.status = 'open', 'kind', s.kind, 'mayName', d.status = 'open' and v_side in (d.opened_by, 'operator'), 'answerBy', s.answer_by, 'answeredAt', s.answered_at, 'decideBy', d.due_at, 'late', s.late_at is not null, 'overdue', s.overdue_at is not null);
end $$;
create function public.voiceup_engine_market_case_rules(p_installation_id uuid, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if p_input is null then perform engine.require_whole_duty(p_installation_id, 'cases'); else perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['answerHours', 'decideDays']);
    if p_input = '{}' then delete from engine.case_setting where installation_id = p_installation_id; else begin insert into engine.case_setting values (p_installation_id, (p_input ->> 'answerHours')::integer, (p_input ->> 'decideDays')::integer) on conflict (installation_id) do update set answer_hours = excluded.answer_hours, decide_days = excluded.decide_days; exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_times'); end; end if; perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'case_rules', p_input); end if;
  return jsonb_build_object('answerHours', (select answer_hours from engine.case_setting where installation_id = p_installation_id), 'decideDays', (select decide_days from engine.case_setting where installation_id = p_installation_id),
    'kinds', coalesce((select jsonb_object_agg(k, n) from (select coalesce(s.kind, 'none') k, count(*) n from engine.dispute d join engine.trade_order o using (order_id) left join engine.case_state s using (dispute_id) where o.installation_id = p_installation_id and d.created_at > now() - interval '90 days' group by 1) x), '{}'),
    'late', coalesce((select jsonb_agg(jsonb_build_object('orderId', o.order_id, 'title', o.title, 'overdue', s.overdue_at is not null, 'decideBy', d.due_at) order by d.due_at) from engine.dispute d join engine.trade_order o using (order_id) join engine.case_state s using (dispute_id) where o.installation_id = p_installation_id and d.status = 'open' and (s.late_at is not null or s.overdue_at is not null)), '[]'));
end $$;
-- ---------------------------------------------------------------- reviews: a second look, and what looks odd
create function public.voiceup_engine_market_review_appeal(p_order_id uuid, p_reason text default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.review; o engine.trade_order;
begin
  select * into o from engine.trade_order where order_id = p_order_id and buyer_account = engine.actor_account(auth.uid()); if not found then perform engine.fail('404', 'order_not_found'); end if; select * into r from engine.review where order_id = p_order_id for update; if not found then return '{"hidden": false}'; end if;
  if p_reason is not null then if r.status <> 'hidden' then perform engine.fail('422', 'review_not_hidden'); end if; begin insert into engine.review_appeal (order_id, account_id, reason) values (p_order_id, o.buyer_account, btrim(p_reason)); exception when unique_violation then perform engine.fail('409', 'already_asked'); when check_violation then perform engine.fail('400', 'reason_required'); end; perform engine.tell_operators(o.installation_id, 'review_appeal', p_order_id, o.title); perform engine.log_trade(o.installation_id, 'order', p_order_id, 'review_appeal', '{}'); end if;
  return jsonb_build_object('hidden', r.status = 'hidden', 'why', case when r.status = 'hidden' then to_jsonb(r) ->> 'hidden_reason' end, 'appeal', (select jsonb_build_object('status', status, 'reason', reason, 'answer', answer) from engine.review_appeal where order_id = p_order_id));
end $$;
create function public.voiceup_engine_market_review_checks(p_installation_id uuid, p_order_id uuid default null, p_show boolean default null, p_answer text default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare a engine.review_appeal; v_title text;
begin
  perform engine.require_whole_duty(p_installation_id, 'reviews');
  if p_order_id is not null then select x.* into a from engine.review_appeal x join engine.review r using (order_id) where x.order_id = p_order_id and r.installation_id = p_installation_id and x.status = 'open' for update of x; if not found then perform engine.fail('404', 'appeal_not_found'); end if; if p_show is null or char_length(btrim(coalesce(p_answer, ''))) not between 1 and 1000 then perform engine.fail('400', 'reason_required'); end if;
    update engine.review_appeal set status = case when p_show then 'shown' else 'kept' end, answer = btrim(p_answer) where order_id = p_order_id; if p_show then update engine.review set status = 'published', hidden_reason = null where order_id = p_order_id; end if; select title into v_title from engine.trade_order where order_id = p_order_id; perform engine.tell(a.account_id, p_installation_id, 'review_answer', p_order_id, v_title); perform engine.log_trade(p_installation_id, 'order', p_order_id, 'review_appeal_' || case when p_show then 'shown' else 'kept' end, '{}'); end if;
  return jsonb_build_object('appeals', coalesce((select jsonb_agg(jsonb_build_object('orderId', x.order_id, 'title', o.title, 'rating', r.rating, 'body', r.body, 'why', r.hidden_reason, 'reason', x.reason) order by x.at) from engine.review_appeal x join engine.review r using (order_id) join engine.trade_order o using (order_id) where r.installation_id = p_installation_id and x.status = 'open'), '[]'),
    -- Signs, not proof: somebody looks, nothing is hidden by itself.
    'signs', coalesce((select jsonb_agg(jsonb_build_object('orderId', order_id, 'title', title, 'seller', display_name, 'rating', rating, 'sign', sign) order by at desc) from (select r.order_id, o.title, p.display_name, r.rating, r.created_at at, case
        when exists (select 1 from engine.seller_helper h where h.membership_id = r.membership_id and h.account_id = o.buyer_account and h.status in ('active', 'ended')) then 'helper'
        when exists (select 1 from engine.trade_order q join engine.order_detail d using (order_id) join engine.trade_order s on s.membership_id = q.membership_id and s.installation_id = q.installation_id and s.buyer_account <> q.buyer_account and s.created_at > now() - interval '90 days' join engine.order_detail e on e.order_id = s.order_id join engine.review z on z.order_id = s.order_id where q.order_id = r.order_id and regexp_replace(coalesce(d.contact ->> 'phone', ''), '\D', '', 'g') <> '' and right(regexp_replace(d.contact ->> 'phone', '\D', '', 'g'), 10) = right(regexp_replace(coalesce(e.contact ->> 'phone', ''), '\D', '', 'g'), 10)) then 'same_phone'
        when (select count(*) from engine.review z where z.membership_id = r.membership_id and z.rating = r.rating and z.rating in (1, 5) and z.created_at between r.created_at - interval '1 hour' and r.created_at + interval '1 hour') >= 5 then 'many_at_once' end sign
      from engine.review r join engine.trade_order o using (order_id) join engine.participant_profile p on p.membership_id = r.membership_id where r.installation_id = p_installation_id and r.status = 'published' and r.created_at > now() - interval '90 days' order by r.created_at desc limit 500) y where sign is not null), '[]'));
end $$;
-- ---------------------------------------------------------------- wishes
create function public.voiceup_engine_market_ideas(p_installation_id uuid, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v_admin boolean := engine.may(p_installation_id, 'help'); i engine.idea; v_id uuid;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; if not v_admin and not engine.marketplace_live(p_installation_id) or not exists (select 1 from engine.marketplace where installation_id = p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  if p_input is not null then perform engine.only_keys(p_input, array['title', 'body', 'vote', 'ideaId', 'status', 'answer']);
    if p_input ? 'ideaId' then select * into i from engine.idea where idea_id::text = p_input ->> 'ideaId' and installation_id = p_installation_id for update; if not found then perform engine.fail('404', 'idea_not_found'); end if; end if;
    if p_input ? 'vote' then if p_input ->> 'vote' = 'true' then insert into engine.idea_vote values (i.idea_id, v_me) on conflict do nothing; else delete from engine.idea_vote where idea_id = i.idea_id and account_id = v_me; end if;
    elsif i.idea_id is not null then if not v_admin then perform engine.fail('403', 'admin_required'); end if; begin update engine.idea set status = p_input ->> 'status', answer = btrim(coalesce(p_input ->> 'answer', '')) where idea_id = i.idea_id; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_idea'); end; perform engine.tell(i.account_id, p_installation_id, 'idea_answer', i.idea_id, i.title); perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'idea_answered', '{}');
    else if (select count(*) from engine.idea where installation_id = p_installation_id and account_id = v_me and at > now() - interval '1 day') >= 5 then perform engine.fail('429', 'too_many_ideas'); end if; begin insert into engine.idea (installation_id, account_id, title, body) values (p_installation_id, v_me, btrim(p_input ->> 'title'), btrim(coalesce(p_input ->> 'body', ''))) returning idea_id into v_id; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_idea'); end; insert into engine.idea_vote values (v_id, v_me); perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'idea', '{}'); end if; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('ideaId', x.idea_id, 'title', x.title, 'body', x.body, 'status', x.status, 'answer', x.answer, 'votes', x.n, 'mine', x.account_id = v_me, 'voted', exists (select 1 from engine.idea_vote w where w.idea_id = x.idea_id and w.account_id = v_me), 'at', x.at) order by x.status in ('done', 'no'), x.n desc, x.at desc) from (select d.*, (select count(*) from engine.idea_vote w where w.idea_id = d.idea_id) n from engine.idea d where d.installation_id = p_installation_id order by d.at desc limit 200) x), '[]');
end $$;
-- ---------------------------------------------------------------- earlier looks
create function engine.keep_look() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  insert into engine.look_version (installation_id, version, branding) select new.installation_id, coalesce(max(version), 0) + 1, old.branding from engine.look_version where installation_id = new.installation_id;
  delete from engine.look_version where installation_id = new.installation_id and version <= (select max(version) - 20 from engine.look_version where installation_id = new.installation_id); return null;
end $$;
create trigger marketplace_keep_look after update of branding on engine.marketplace for each row when (old.branding is distinct from new.branding) execute function engine.keep_look();
create function public.voiceup_engine_market_look_versions(p_installation_id uuid, p_version integer default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v jsonb;
begin
  perform engine.require_operator(p_installation_id);
  if p_version is not null then select branding into v from engine.look_version where installation_id = p_installation_id and version = p_version; if not found then perform engine.fail('404', 'version_not_found'); end if; perform public.voiceup_engine_market_save_look(p_installation_id, engine.keys_of(v, array['color', 'tagline', 'paper', 'accent', 'type', 'corners', 'logo'])); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('version', version, 'at', at, 'look', branding) order by version desc) from engine.look_version where installation_id = p_installation_id), '[]');
end $$;
-- ---------------------------------------------------------------- figures of a buying team
create function public.voiceup_engine_buying_figures(p_team_id uuid, p_days integer default 90) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare t engine.buying_team; v_from timestamptz;
begin
  select b.* into t from engine.buying_team b join engine.buying_member m using (team_id) where b.team_id = p_team_id and m.account_id = engine.actor_account(auth.uid()) and m.active and m.role <> 'requester'; if not found then perform engine.fail('404', 'team_not_found'); end if; if p_days is null or p_days not between 1 and 366 then perform engine.fail('400', 'invalid_filter'); end if; v_from := now() - make_interval(days => p_days);
  return (with o as (select q.requester, q.category[1] kind, q.title, q.created_at asked, p.issued_at, t2.amount_minor + coalesce(d.delivery_minor, 0) m, f.display_name supplier from engine.purchase_order p join engine.requisition q using (requisition_id) join engine.trade_order t2 on t2.order_id = p.order_id left join engine.order_detail d on d.order_id = p.order_id join engine.participant_profile f on f.membership_id = t2.membership_id where p.team_id = p_team_id and p.issued_at >= v_from and t2.status <> 'cancelled')
    select jsonb_build_object('currency', t.currency, 'orders', (select count(*) from o), 'spentMinor', (select coalesce(sum(m), 0)::bigint from o), 'daysToOrder', (select round(avg(extract(epoch from issued_at - asked) / 86400)::numeric, 1) from o),
      'waiting', (select count(*) from engine.requisition q where q.team_id = p_team_id and not exists (select 1 from engine.purchase_order p where p.requisition_id = q.requisition_id) and q.created_at >= v_from),
      'bySupplier', coalesce((select jsonb_agg(jsonb_build_object('name', supplier, 'minor', m, 'n', n) order by m desc) from (select supplier, sum(m)::bigint m, count(*) n from o group by 1 order by 2 desc limit 20) x), '[]'), 'byKind', coalesce((select jsonb_agg(jsonb_build_object('name', kind, 'minor', m, 'n', n) order by m desc) from (select kind, sum(m)::bigint m, count(*) n from o group by 1 order by 2 desc limit 20) x), '[]'),
      'byPerson', coalesce((select jsonb_agg(jsonb_build_object('name', engine.account_email(requester), 'minor', m, 'n', n) order by m desc) from (select requester, sum(m)::bigint m, count(*) n from o group by 1 order by 2 desc limit 20) x), '[]')));
end $$;
-- ---------------------------------------------------------------- what is left after costs
create function public.voiceup_engine_saas_costs(p_business_id uuid, p_month date default null, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_month date := date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Kolkata')::date))::date; v_inst uuid;
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'commerce') then perform engine.fail('404', 'business_not_found'); end if;
  if p_input is not null then perform engine.only_keys(p_input, array['what', 'amountMinor', 'installationId', 'remove']);
    if p_input ? 'remove' then delete from engine.saas_cost where business_id = p_business_id and cost_id::text = p_input ->> 'remove'; if not found then perform engine.fail('404', 'cost_not_found'); end if;
    else if p_input ->> 'installationId' is not null then select installation_id into v_inst from engine.marketplace where business_id = p_business_id and installation_id::text = p_input ->> 'installationId'; if not found then perform engine.fail('404', 'marketplace_not_found'); end if; end if; if (select count(*) from engine.saas_cost where business_id = p_business_id and month = v_month) >= 200 then perform engine.fail('429', 'too_many_costs'); end if;
      begin insert into engine.saas_cost (business_id, installation_id, month, what, amount_minor) values (p_business_id, v_inst, v_month, btrim(p_input ->> 'what'), (p_input ->> 'amountMinor')::bigint); exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_cost'); end; end if; end if;
  -- What was paid in the month, without tax, less partners' shares and the costs written here. Costs for everybody are shared equally.
  return (with m as (select x.installation_id, x.name from engine.marketplace x where x.business_id = p_business_id), k as (select * from engine.saas_cost where business_id = p_business_id and month = v_month), b as (select c.installation_id, x.bill_id, x.total_minor - x.tax_minor net from engine.bill x join engine.commercial_subscription c using (subscription_id) join m using (installation_id) where c.subject_type = 'marketplace' and x.status = 'paid' and x.currency = 'INR' and date_trunc('month', x.closed_at at time zone 'Asia/Kolkata')::date = v_month),
    r as (select m.installation_id, m.name, coalesce((select sum(net) from b where b.installation_id = m.installation_id), 0)::bigint i, coalesce((select sum(h.amount_minor) from engine.partner_share h join b using (bill_id) where b.installation_id = m.installation_id), 0)::bigint p, (coalesce((select sum(amount_minor) from k where k.installation_id = m.installation_id), 0) + coalesce((select sum(amount_minor) from k where k.installation_id is null), 0) / greatest((select count(*) from m), 1))::bigint c from m)
    select jsonb_build_object('month', v_month, 'costs', coalesce((select jsonb_agg(jsonb_build_object('costId', cost_id, 'what', what, 'amountMinor', amount_minor, 'marketplace', (select name from m where m.installation_id = k.installation_id)) order by at) from k), '[]'), 'marketplaces', coalesce((select jsonb_agg(jsonb_build_object('installationId', installation_id, 'name', name, 'incomeMinor', i, 'partnersMinor', p, 'costMinor', c, 'leftMinor', i - p - c) order by i - p - c desc, name) from r), '[]')));
end $$;
-- ---------------------------------------------------------------- what comes by itself
create function engine.case_and_lead_tick(p_limit integer) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare r record; n_late integer := 0; n_over integer := 0; n_lead integer := 0;
begin
  for r in select d.dispute_id, d.order_id, d.opened_by, o.installation_id, o.title, o.buyer_account, o.membership_id from engine.case_state s join engine.dispute d using (dispute_id) join engine.trade_order o using (order_id) where d.status = 'open' and s.answered_at is null and s.late_at is null and s.answer_by < now() order by s.answer_by limit p_limit for update of s skip locked loop
    update engine.case_state set late_at = now() where dispute_id = r.dispute_id; perform engine.tell(case r.opened_by when 'buyer' then engine.member_account(r.membership_id) else r.buyer_account end, r.installation_id, 'dispute_late', r.order_id, r.title); perform engine.tell_operators(r.installation_id, 'dispute_late', r.order_id, r.title); n_late := n_late + 1; end loop;
  for r in select d.dispute_id, d.order_id, o.installation_id, o.title from engine.dispute d join engine.trade_order o using (order_id) join engine.case_state s using (dispute_id) where d.status = 'open' and d.due_at < now() and s.overdue_at is null order by d.due_at limit p_limit for update of s skip locked loop
    update engine.case_state set overdue_at = now() where dispute_id = r.dispute_id; perform engine.tell_operators(r.installation_id, 'dispute_overdue', r.order_id, r.title); n_over := n_over + 1; end loop;
  for r in select l.* from engine.lead l where l.stage not in ('won', 'lost') and l.next_on <= (now() at time zone 'Asia/Kolkata')::date and l.told_on is distinct from l.next_on order by l.next_on limit p_limit for update skip locked loop
    update engine.lead set told_on = next_on where lead_id = r.lead_id; if r.member is null then perform engine.tell_operators(r.installation_id, 'lead_due', r.lead_id, r.name); else perform engine.tell(engine.member_account(r.member), r.installation_id, 'lead_due', r.lead_id, r.name); end if; n_lead := n_lead + 1; end loop;
  return jsonb_build_object('casesLate', n_late, 'casesOverdue', n_over, 'leadsDue', n_lead);
end $$;
create or replace function engine.message_tidy() returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare a integer; b integer;
begin
  delete from engine.message_out where finished_at < now() - interval '90 days'; get diagnostics a = row_count; update engine.ai_run set status = 'failed', problem = 'no_answer', cost_minor = estimate_minor, finished_at = now() where status = 'asked' and at < now() - interval '15 minutes'; get diagnostics b = row_count; return jsonb_build_object('removed', a, 'closed', b, 'freeTimes', engine.slot_tick()) || engine.own_time_tick(200) || engine.case_and_lead_tick(200);
end $$;
-- ---------------------------------------------------------------- records leave with an export
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports', 'customerNotes', 'makerClaims', 'messageSetting', 'messagesSent', 'helperUses', 'remarks', 'layout', 'helpPages', 'helpFiles', 'serviceNotes', 'supportAsked', 'wordRules', 'caseFiles', 'leads', 'cameFrom', 'sourceCosts', 'ideas'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges', 'myCustomerNotes', 'team', 'counterSales', 'myLeads', 'deliveryTimes'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests', 'messageChoices', 'myHelpFiles', 'waitingFor', 'myCaseFiles', 'repeatingRequests', 'myIdeas'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
    when 'leads' then 'select l.lead_id::text, engine.camel(to_jsonb(l) - ''account_id'') from engine.lead l where l.installation_id = $1 and l.member is null'
    when 'myLeads' then 'select l.lead_id::text, engine.camel(to_jsonb(l) - ''account_id'') from (select *, member membership_id from engine.lead where member is not null) l where l.installation_id = $1' || s.mine
    when 'cameFrom' then 'select f.day || f.source || f.campaign, engine.camel(to_jsonb(f)) from engine.came_from f where f.installation_id = $1'
    when 'sourceCosts' then 'select f.source || f.month, engine.camel(to_jsonb(f)) from engine.source_cost f where f.installation_id = $1'
    when 'ideas' then 'select i.idea_id::text, engine.camel(to_jsonb(i) - ''account_id'') from engine.idea i where i.installation_id = $1'
    when 'myIdeas' then 'select i.idea_id::text, engine.camel(to_jsonb(i) - ''account_id'') from engine.idea i where i.installation_id = $1 and i.account_id = $2'
    when 'deliveryTimes' then 'select l.time_id::text, engine.camel(to_jsonb(l)) from engine.delivery_time l where l.live' || s.mine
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

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_leads', 'voiceup_engine_market_save_lead', 'voiceup_engine_market_came_from', 'voiceup_engine_market_order_from', 'voiceup_engine_market_sources', 'voiceup_engine_market_delivery_times', 'voiceup_engine_market_order_time', 'voiceup_engine_market_case_state', 'voiceup_engine_market_case_rules', 'voiceup_engine_market_review_appeal', 'voiceup_engine_market_review_checks', 'voiceup_engine_market_ideas', 'voiceup_engine_market_look_versions', 'voiceup_engine_buying_figures', 'voiceup_engine_saas_costs']::text[])) or (n.nspname = 'engine' and p.proname = any(array['lead_side', 'lead_points', 'source_word', 'case_opened', 'case_started', 'case_answered', 'keep_look', 'case_and_lead_tick']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_came_from') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
