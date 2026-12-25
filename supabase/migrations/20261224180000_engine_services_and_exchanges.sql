-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): how a service is given (at home, at the provider's place, online), packages of visits that are bought once or every month,
-- help that is needed now, and exchanging goods for another option. Extends 20261224179000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.service_way (
  listing_id uuid not null references engine.listing(listing_id) on delete restrict, way text not null check (way in ('home', 'place', 'online')), extra_minor bigint not null default 0 check (extra_minor between 0 and 100000000), detail text not null default '' check (char_length(detail) <= 500), primary key (listing_id, way)
);
create table engine.booking_way (order_id uuid primary key references engine.trade_order(order_id) on delete restrict, way text not null check (way in ('home', 'place', 'online')), extra_minor bigint not null default 0, detail text not null default '');
create table engine.visit_pack (
  pack_id uuid primary key default gen_random_uuid(), listing_id uuid not null references engine.listing(listing_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 80), visits integer not null check (visits between 1 and 200), price_minor bigint not null check (price_minor between 1 and 1000000000000),
  days integer not null check (days between 7 and 1095), repeats boolean not null default false, active boolean not null default true
);
create index visit_pack_idx on engine.visit_pack (listing_id) where active;
create table engine.owned_pack (
  owned_id uuid primary key default gen_random_uuid(), pack_id uuid not null references engine.visit_pack(pack_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, order_id uuid not null unique references engine.trade_order(order_id) on delete restrict,
  visits integer not null, used integer not null default 0 check (used >= 0 and used <= visits), ends_at timestamptz not null, stopping boolean not null default false, next_order uuid references engine.trade_order(order_id) on delete restrict, creation_key text not null, at timestamptz not null default now(), unique (account_id, creation_key)
);
create index owned_pack_account_idx on engine.owned_pack (account_id, ends_at desc);
create table engine.pack_use (order_id uuid primary key references engine.trade_order(order_id) on delete restrict, owned_id uuid not null references engine.owned_pack(owned_id) on delete restrict, given_back boolean not null default false);
create table engine.ready_now (membership_id uuid primary key references engine.participant_profile(membership_id) on delete restrict, territory text[] not null, until timestamptz not null);
create table engine.now_request (
  request_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, category text[] not null, territory text[] not null, detail text not null check (char_length(btrim(detail)) between 3 and 500), most_minor bigint check (most_minor > 0),
  contact jsonb not null, status text not null default 'open' check (status in ('open', 'taken', 'cancelled')), order_id uuid references engine.trade_order(order_id) on delete restrict, until timestamptz not null, at timestamptz not null default now(), check ((status = 'taken') = (order_id is not null))
);
create unique index now_request_one_idx on engine.now_request (installation_id, account_id) where status = 'open';
create index now_request_open_idx on engine.now_request (installation_id, until) where status = 'open';
create table engine.exchange (
  return_id uuid primary key references engine.return_request(return_id) on delete restrict, listing_id uuid not null references engine.listing(listing_id) on delete restrict, variant_id uuid references engine.listing_variant(variant_id) on delete restrict, quantity integer not null check (quantity > 0), unit_minor bigint not null check (unit_minor >= 0), paid_minor bigint not null check (paid_minor >= 0),
  new_order_id uuid unique references engine.trade_order(order_id) on delete restrict
);
do $$ declare t text; r text; begin
  foreach t in array array['service_way', 'booking_way', 'visit_pack', 'owned_pack', 'pack_use', 'ready_now', 'now_request', 'exchange'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
create function public.voiceup_engine_market_save_ways(p_listing_id uuid, p_ways jsonb, p_packs jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null); x jsonb; v_keep uuid[] := '{}'; v_id uuid;
begin
  if l.kind <> 'service' then perform engine.fail('422', 'service_only'); end if; if jsonb_typeof(p_ways) is distinct from 'array' or jsonb_array_length(p_ways) not between 1 and 3 or jsonb_typeof(p_packs) is distinct from 'array' or jsonb_array_length(p_packs) > 12 then perform engine.fail('400', 'invalid_ways'); end if;
  delete from engine.service_way where listing_id = p_listing_id;
  begin
    for x in select e from jsonb_array_elements(p_ways) e loop perform engine.only_keys(x, array['way', 'extraMinor', 'detail']); insert into engine.service_way values (p_listing_id, x ->> 'way', coalesce((x ->> 'extraMinor')::bigint, 0), btrim(coalesce(x ->> 'detail', ''))); end loop;
    for x in select e from jsonb_array_elements(p_packs) e loop
      perform engine.only_keys(x, array['packId', 'name', 'visits', 'priceMinor', 'days', 'repeats']);
      -- A package somebody bought keeps its terms; changing it makes a new one.
      select pack_id into v_id from engine.visit_pack where pack_id::text = x ->> 'packId' and listing_id = p_listing_id and active and name = btrim(x ->> 'name') and visits = (x ->> 'visits')::integer and price_minor = (x ->> 'priceMinor')::bigint and days = (x ->> 'days')::integer and repeats = coalesce((x ->> 'repeats')::boolean, false);
      if v_id is null then insert into engine.visit_pack (listing_id, name, visits, price_minor, days, repeats) values (p_listing_id, btrim(x ->> 'name'), (x ->> 'visits')::integer, (x ->> 'priceMinor')::bigint, (x ->> 'days')::integer, coalesce((x ->> 'repeats')::boolean, false)) returning pack_id into v_id; end if; v_keep := v_keep || v_id;
    end loop;
  exception when unique_violation or check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_ways'); end;
  update engine.visit_pack set active = false where listing_id = p_listing_id and pack_id <> all(v_keep); return jsonb_build_object('saved', true);
end $$;
-- The provider's own place and an online link are only told to people who booked.
create function public.voiceup_engine_market_service_ways(p_listing_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select jsonb_build_object('ways', coalesce((select jsonb_agg(jsonb_build_object('way', w.way, 'extraMinor', w.extra_minor) || case when engine.owns_membership(l.membership_id) then jsonb_build_object('detail', w.detail) else '{}' end order by w.way) from engine.service_way w where w.listing_id = l.listing_id), '[]'),
    'packs', coalesce((select jsonb_agg(jsonb_build_object('packId', p.pack_id, 'name', p.name, 'visits', p.visits, 'priceMinor', p.price_minor, 'days', p.days, 'repeats', p.repeats) order by p.visits, p.price_minor) from engine.visit_pack p where p.listing_id = l.listing_id and p.active), '[]'),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('ownedId', o.owned_id, 'name', p.name, 'left', o.visits - o.used, 'endsAt', o.ends_at) order by o.ends_at) from engine.owned_pack o join engine.visit_pack p using (pack_id) join engine.trade_order t on t.order_id = o.order_id where p.listing_id = l.listing_id and o.account_id = engine.actor_account(auth.uid()) and o.ends_at > now() and o.used < o.visits and t.status in ('accepted', 'fulfilled', 'completed')), '[]'))
  from engine.listing l where l.listing_id = p_listing_id and (engine.owns_membership(l.membership_id) or (l.status = 'published' and engine.marketplace_live(l.installation_id)))
$$;
-- A booking with the way it is given, and with visits from a package when the buyer has one.
create function public.voiceup_engine_market_book_way(p_listing_id uuid, p_starts timestamptz[], p_party_size integer, p_territory jsonb, p_contact jsonb, p_seen_price_minor bigint, p_way text, p_owned_id uuid, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v jsonb; w engine.service_way; o record; k engine.owned_pack; v_extra bigint; v_need integer;
begin
  if exists (select 1 from engine.service_way where listing_id = p_listing_id) then select * into w from engine.service_way where listing_id = p_listing_id and way = p_way; if not found then perform engine.fail('422', 'way_not_offered'); end if; end if;
  if w.way = 'home' then perform engine.check_contact(p_contact, true); end if;
  v := public.voiceup_engine_market_book(p_listing_id, p_starts, p_party_size, p_territory, p_contact, p_seen_price_minor, p_idempotency_key); if (v ->> 'replayed')::boolean then return v; end if;
  if p_owned_id is not null then
    v_need := jsonb_array_length(v -> 'orders') * p_party_size;
    select x.* into k from engine.owned_pack x join engine.visit_pack p using (pack_id) join engine.trade_order t on t.order_id = x.order_id where x.owned_id = p_owned_id and x.account_id = engine.actor_account(auth.uid()) and p.listing_id = p_listing_id and x.ends_at > now() and t.status in ('accepted', 'fulfilled', 'completed') for update of x;
    if not found or k.visits - k.used < v_need then perform engine.fail('422', 'pack_not_enough'); end if;
    if exists (select 1 from unnest(p_starts) u where u > k.ends_at) then perform engine.fail('422', 'pack_ends_before'); end if; update engine.owned_pack set used = used + v_need where owned_id = p_owned_id;
  end if;
  for o in select t.* from jsonb_array_elements_text(v -> 'orders') x join engine.trade_order t on t.order_id = x::uuid loop
    if p_owned_id is not null then insert into engine.pack_use values (o.order_id, p_owned_id); update engine.trade_order set amount_minor = 0, marketplace_commission_minor = 0, saas_commission_minor = 0 where order_id = o.order_id; update engine.order_detail set unit_minor = 0 where order_id = o.order_id; end if;
    if w.way is not null then insert into engine.booking_way values (o.order_id, w.way, w.extra_minor, w.detail); if w.extra_minor > 0 then update engine.order_detail set delivery_minor = w.extra_minor where order_id = o.order_id; end if; end if;
  end loop;
  return v;
end $$;
create function public.voiceup_engine_market_buy_pack(p_pack_id uuid, p_territory jsonb, p_contact jsonb, p_seen_price_minor bigint, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.visit_pack; l engine.listing; v_me uuid := engine.actor_account(auth.uid()); k engine.owned_pack; o engine.trade_order; v_place text[]; v_contact jsonb;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform pg_advisory_xact_lock(hashtextextended('engine.pack:' || v_me::text, 0)); select * into k from engine.owned_pack where account_id = v_me and creation_key = p_idempotency_key; if found then return jsonb_build_object('ownedId', k.owned_id, 'orderId', k.order_id, 'replayed', true); end if;
  select * into p from engine.visit_pack where pack_id = p_pack_id and active; select * into l from engine.listing where listing_id = p.listing_id and status = 'published'; if l.listing_id is null then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(l.installation_id, 'listings'); if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if; if p.price_minor is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', p.price_minor::text); end if;
  v_place := engine.text_path(p_territory); if not engine.covers(l.territory, v_place) then perform engine.fail('422', 'not_delivered_here'); end if; perform engine.require_right(l.installation_id, l.membership_id, v_place, l.category); v_contact := engine.check_contact(p_contact, false);
  o := engine.create_order(l.installation_id, v_me, l.membership_id, l.listing_id, null, left(l.title || ' · ' || p.name, 160), 1, p.price_minor, l.currency, v_place, null, 'pack:' || p_idempotency_key);
  insert into engine.order_detail (order_id, unit_minor, tax_bps, method, contact) values (o.order_id, p.price_minor, coalesce((select tax_bps from engine.listing_terms where listing_id = l.listing_id), 0), 'arrange', v_contact);
  insert into engine.owned_pack (pack_id, account_id, order_id, visits, ends_at, creation_key) values (p_pack_id, v_me, o.order_id, p.visits, now() + make_interval(days => p.days), p_idempotency_key) returning * into k; return jsonb_build_object('ownedId', k.owned_id, 'orderId', o.order_id, 'replayed', false);
end $$;
create function public.voiceup_engine_market_my_packs(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('ownedId', o.owned_id, 'orderId', o.order_id, 'service', l.title, 'listingId', l.listing_id, 'seller', q.display_name, 'name', p.name, 'visits', o.visits, 'left', o.visits - o.used, 'endsAt', o.ends_at, 'repeats', p.repeats, 'stopping', o.stopping, 'ready', t.status in ('accepted', 'fulfilled', 'completed'), 'over', o.ends_at <= now()) order by o.ends_at desc), '[]')
  from engine.owned_pack o join engine.visit_pack p using (pack_id) join engine.listing l using (listing_id) join engine.participant_profile q using (membership_id) join engine.trade_order t on t.order_id = o.order_id where l.installation_id = p_installation_id and o.account_id = engine.actor_account(auth.uid()) and t.status <> 'cancelled'
$$;
create function public.voiceup_engine_market_stop_pack(p_owned_id uuid, p_stop boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin update engine.owned_pack set stopping = p_stop where owned_id = p_owned_id and account_id = engine.actor_account(auth.uid()) and next_order is null and p_stop is not null; if not found then perform engine.fail('404', 'pack_not_found'); end if; return jsonb_build_object('stopping', p_stop); end $$;
-- A cancelled visit goes back into its package.
create function engine.visit_back() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare u engine.pack_use;
begin
  update engine.pack_use set given_back = true where order_id = new.order_id and not given_back returning * into u; if found then update engine.owned_pack set used = greatest(0, used - new.quantity) where owned_id = u.owned_id; end if; return null;
end $$;
create trigger visit_back after update of status on engine.trade_order for each row when (new.status = 'cancelled' and old.status <> 'cancelled') execute function engine.visit_back();
-- A monthly package renews as a new order, which the provider accepts and the buyer pays, unless the buyer has stopped it.
create function engine.packs_renew() returns integer language plpgsql set search_path = pg_catalog, engine as $$
declare k record; o engine.trade_order; d engine.order_detail; n integer := 0;
begin
  for k in select x.*, p.price_minor, p.visits pack_visits, p.days, p.name, l.title, l.installation_id, l.membership_id, l.currency, l.listing_id, t.territory from engine.owned_pack x join engine.visit_pack p using (pack_id) join engine.listing l using (listing_id) join engine.trade_order t on t.order_id = x.order_id
      where p.repeats and p.active and not x.stopping and x.next_order is null and x.ends_at < now() and x.ends_at > now() - interval '30 days' and t.status in ('accepted', 'fulfilled', 'completed') and l.status = 'published' and engine.marketplace_live(l.installation_id) and engine.participant_covers(l.installation_id, l.membership_id, t.territory, l.category) for update of x skip locked loop
    begin
      perform engine.as_person(k.account_id); select * into d from engine.order_detail where order_id = k.order_id;
      o := engine.create_order(k.installation_id, k.account_id, k.membership_id, k.listing_id, null, left(k.title || ' · ' || k.name, 160), 1, k.price_minor, k.currency, k.territory, null, 'pack:again:' || k.owned_id);
      insert into engine.order_detail (order_id, unit_minor, tax_bps, method, contact) values (o.order_id, k.price_minor, d.tax_bps, 'arrange', d.contact);
      insert into engine.owned_pack (pack_id, account_id, order_id, visits, ends_at, creation_key) values (k.pack_id, k.account_id, o.order_id, k.pack_visits, now() + make_interval(days => k.days), 'again:' || k.owned_id); update engine.owned_pack set next_order = o.order_id where owned_id = k.owned_id; n := n + 1;
      insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (k.account_id, k.installation_id, 'pack_again', o.order_id, k.title);
    exception when others then update engine.owned_pack set stopping = true where owned_id = k.owned_id; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (k.account_id, k.installation_id, 'pack_held', k.owned_id, k.title); end;
  end loop; perform engine.as_person(null); return n;
end $$;
create or replace function public.voiceup_engine_selling_tick(p_limit integer default 100) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.repeat_order; m record; v text; n_placed integer := 0; n_held integer := 0; n_charged integer := 0; n_ended integer := 0; v_most integer := least(greatest(p_limit, 1), 1000);
begin
  for r in select * from engine.repeat_order where status = 'on' and next_on <= current_date order by next_on, repeat_id limit v_most for update skip locked loop
    -- One order that cannot be placed never holds up the others.
    perform engine.as_person(r.account_id); begin v := engine.repeat_once(r); exception when others then v := 'failed'; end; perform engine.as_person(null);
    -- Missing goods are tried again tomorrow, at most a week. A higher price or an unread policy waits for the person.
    update engine.repeat_order set problem = v, next_on = case when v is null then greatest(next_on + every_days, current_date + 1) when v = 'out_of_stock' and next_on > current_date - 7 then next_on else next_on end, status = case when v is null or (v = 'out_of_stock' and next_on > current_date - 7) then 'on' else 'paused' end where repeat_id = r.repeat_id;
    if v is null then n_placed := n_placed + 1; else n_held := n_held + 1; if r.problem is distinct from v then insert into engine.notice (account_id, installation_id, kind, subject_id, title) select r.account_id, r.installation_id, 'repeat_held', r.repeat_id, l.title from engine.listing l where l.listing_id = r.listing_id; end if; end if;
  end loop;
  for m in select x.*, p.installation_id, p.name from engine.member x join engine.member_plan p using (plan_id) where x.status in ('active', 'leaving') and x.period_end <= now() + interval '7 days' order by x.period_end, x.member_id limit v_most for update of x skip locked loop
    if m.status = 'active' and m.price_minor > 0 then
      insert into engine.member_charge (member_id, starts, ends, amount_minor) values (m.member_id, m.period_end, m.period_end + case m.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end, m.price_minor) on conflict (member_id, starts) do nothing;
      if found then n_charged := n_charged + 1; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (m.account_id, m.installation_id, 'member_due', m.member_id, m.name); end if;
    elsif m.status = 'active' and m.period_end <= now() then update engine.member set period_end = m.period_end + case m.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end where member_id = m.member_id;
    end if;
    -- The better price stops at the end of what was paid; the plan itself ends a week later.
    if (m.status = 'leaving' and m.period_end <= now()) or (m.status = 'active' and m.price_minor > 0 and m.period_end <= now() - interval '7 days') then
      update engine.member set status = 'ended', ended_at = now() where member_id = m.member_id; update engine.member_charge set status = 'dropped' where member_id = m.member_id and status = 'due'; n_ended := n_ended + 1; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (m.account_id, m.installation_id, 'member_ended', m.member_id, m.name);
    end if;
  end loop;
  return jsonb_build_object('placed', n_placed, 'held', n_held, 'charged', n_charged, 'ended', n_ended, 'packs', engine.packs_renew());
end $$;

create function public.voiceup_engine_market_ready(p_installation_id uuid, p_minutes integer, p_territory jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.my_selling_membership(p_installation_id, 'service'); v_place text[]; r engine.ready_now;
begin
  if v_me is null then perform engine.fail('403', 'selling_role_required'); end if;
  if p_minutes = 0 then delete from engine.ready_now where membership_id = v_me;
  elsif p_minutes is not null then
    if p_minutes not between 15 and 720 then perform engine.fail('400', 'invalid_time'); end if; v_place := engine.text_path(p_territory); if cardinality(v_place) = 0 or not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
    insert into engine.ready_now values (v_me, v_place, now() + make_interval(mins => p_minutes)) on conflict (membership_id) do update set territory = excluded.territory, until = excluded.until;
  end if;
  select * into r from engine.ready_now where membership_id = v_me and until > now();
  return jsonb_build_object('until', r.until, 'territory', to_jsonb(r.territory), 'calls', case when r.membership_id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('requestId', q.request_id, 'category', to_jsonb(q.category), 'territory', to_jsonb(q.territory), 'detail', q.detail, 'mostMinor', q.most_minor, 'until', q.until, 'city', q.contact ->> 'city',
      'services', (select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'priceMinor', l.price_minor, 'currency', l.currency) order by l.price_minor) from engine.listing l where l.membership_id = v_me and l.kind = 'service' and l.status = 'published' and engine.covers(q.category, l.category) and engine.covers(l.territory, q.territory) and (q.most_minor is null or l.price_minor <= q.most_minor))) order by q.at)
    from engine.now_request q where q.installation_id = p_installation_id and q.status = 'open' and q.until > now() and q.account_id <> engine.actor_account(auth.uid()) and engine.overlaps(r.territory, q.territory) and engine.now_fits(q, v_me)), '[]') end);
end $$;
create function engine.now_fits(q engine.now_request, p_membership uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.listing l where l.membership_id = p_membership and l.kind = 'service' and l.status = 'published' and engine.covers(q.category, l.category) and engine.covers(l.territory, q.territory) and (q.most_minor is null or l.price_minor <= q.most_minor) and engine.participant_covers(q.installation_id, p_membership, q.territory, l.category))
$$;
create function public.voiceup_engine_market_need_now(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); q engine.now_request; n integer := 0; r record;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_input is not null then
    perform engine.require_trading(p_installation_id, 'listings'); perform engine.require_policies(v_me, p_installation_id, 'order');
    if p_input ->> 'cancel' = 'true' then update engine.now_request set status = 'cancelled', contact = '{}' where installation_id = p_installation_id and account_id = v_me and status = 'open';
    else
      perform engine.only_keys(p_input, array['category', 'territory', 'detail', 'mostMinor', 'contact', 'minutes']); update engine.now_request set status = 'cancelled', contact = '{}' where installation_id = p_installation_id and account_id = v_me and status = 'open' and until <= now();
      if (select count(*) from engine.now_request where account_id = v_me and at > now() - interval '1 hour') >= 6 then perform engine.fail('429', 'too_many_requests'); end if;
      begin insert into engine.now_request (installation_id, account_id, category, territory, detail, most_minor, contact, until) values (p_installation_id, v_me, engine.text_path(p_input -> 'category'), engine.text_path(p_input -> 'territory'), btrim(p_input ->> 'detail'), (p_input ->> 'mostMinor')::bigint, engine.check_contact(p_input -> 'contact', true), now() + make_interval(mins => least(greatest(coalesce((p_input ->> 'minutes')::integer, 15), 5), 120))) returning * into q;
      exception when unique_violation then perform engine.fail('409', 'request_open'); when check_violation or not_null_violation or invalid_text_representation then perform engine.fail('400', 'invalid_request'); end;
      for r in select x.membership_id from engine.ready_now x join engine.participant_profile p using (membership_id) where p.installation_id = p_installation_id and x.until > now() and engine.overlaps(x.territory, q.territory) and engine.now_fits(q, x.membership_id) loop perform engine.tell(engine.member_account(r.membership_id), p_installation_id, 'now_call', q.request_id, q.detail); n := n + 1; end loop;
    end if;
  end if;
  select * into q from engine.now_request where installation_id = p_installation_id and account_id = v_me order by at desc limit 1;
  return jsonb_build_object('told', n, 'ready', (select count(*) from engine.ready_now x join engine.participant_profile p using (membership_id) where p.installation_id = p_installation_id and x.until > now()), 'request', case when q.request_id is not null and q.at > now() - interval '1 day' then jsonb_build_object('requestId', q.request_id, 'detail', q.detail, 'status', case when q.status = 'open' and q.until <= now() then 'over' else q.status end, 'until', q.until, 'orderId', q.order_id, 'by', (select p.display_name from engine.trade_order o join engine.participant_profile p using (membership_id) where o.order_id = q.order_id)) end);
end $$;
-- The first provider to answer gets it. The request is locked, so two can never both have it.
create function public.voiceup_engine_market_take_now(p_request_id uuid, p_listing_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare q engine.now_request; l engine.listing; o engine.trade_order;
begin
  select * into q from engine.now_request where request_id = p_request_id for update; select * into l from engine.listing where listing_id = p_listing_id and kind = 'service' and status = 'published';
  if q.request_id is null or l.listing_id is null or l.installation_id <> q.installation_id or not engine.owns_membership(l.membership_id) or not exists (select 1 from engine.ready_now where membership_id = l.membership_id and until > now()) or not engine.covers(q.category, l.category) or not engine.covers(l.territory, q.territory) or l.price_minor > q.most_minor or not engine.participant_covers(q.installation_id, l.membership_id, q.territory, l.category) then perform engine.fail('404', 'request_not_found'); end if;
  if q.status <> 'open' or q.until <= now() then perform engine.fail('409', 'request_taken'); end if;
  o := engine.create_order(q.installation_id, q.account_id, l.membership_id, l.listing_id, null, l.title, 1, l.price_minor, l.currency, q.territory, now(), 'now:' || p_request_id);
  insert into engine.order_detail (order_id, unit_minor, tax_bps, method, contact, delivery_note) values (o.order_id, l.price_minor, coalesce((select tax_bps from engine.listing_terms where listing_id = l.listing_id), 0), 'arrange', q.contact, left(q.detail, 200)); update engine.trade_order set status = 'accepted', revision = revision + 1 where order_id = o.order_id; perform engine.log_trade(o.installation_id, 'order', o.order_id, 'accepted', '{"by": "now"}');
  update engine.now_request set status = 'taken', order_id = o.order_id, contact = '{}' where request_id = p_request_id; perform engine.tell(q.account_id, q.installation_id, 'now_taken', o.order_id, l.title); return jsonb_build_object('orderId', o.order_id);
end $$;

-- Exchange: the old goods come back, another option goes out; a dearer one is paid for, a cheaper one gives money back.
create function public.voiceup_engine_market_exchange_choices(p_order_id uuid) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'variantId', v.variant_id, 'title', l.title, 'option', v.label, 'priceMinor', coalesce(v.price_minor, l.price_minor), 'stock', coalesce(v.stock, l.stock)) order by l.listing_id = o.listing_id desc, l.title, v.position) from engine.listing l left join engine.listing_variant v on v.listing_id = l.listing_id and v.active
    where l.membership_id = o.membership_id and l.kind = 'product' and l.status = 'published' and l.currency = o.currency and coalesce(v.stock, l.stock) > 0 and engine.covers(l.territory, o.territory) and not exists (select 1 from engine.rental_terms h where h.listing_id = l.listing_id) and not exists (select 1 from engine.digital_item h where h.listing_id = l.listing_id) and not exists (select 1 from engine.resale h where h.listing_id = l.listing_id)
      and (l.listing_id <> o.listing_id or v.variant_id is distinct from (select variant_id from engine.order_detail where order_id = p_order_id))), '[]');
end $$;
create function public.voiceup_engine_market_ask_exchange(p_order_id uuid, p_quantity integer, p_reason text, p_note text, p_listing_id uuid, p_variant_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v jsonb; o engine.trade_order; x jsonb;
begin
  select e into x from jsonb_array_elements(public.voiceup_engine_market_exchange_choices(p_order_id)) e where e ->> 'listingId' = p_listing_id::text and (e ->> 'variantId') is not distinct from p_variant_id::text; if x is null or (x ->> 'stock')::integer < p_quantity then perform engine.fail('422', 'exchange_not_possible'); end if;
  select * into o from engine.trade_order where order_id = p_order_id; v := public.voiceup_engine_market_request_return(p_order_id, p_quantity, p_reason, p_note, 'replacement');
  insert into engine.exchange (return_id, listing_id, variant_id, quantity, unit_minor, paid_minor) values ((v ->> 'returnId')::uuid, p_listing_id, p_variant_id, p_quantity, (x ->> 'priceMinor')::bigint, round((o.amount_minor - engine.refunded(p_order_id)) * p_quantity / o.quantity::numeric)); return v;
end $$;
create function public.voiceup_engine_market_exchange(p_order_id uuid) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller', 'operator');
begin return coalesce((select jsonb_agg(jsonb_build_object('returnId', e.return_id, 'title', l.title, 'option', v.label, 'quantity', e.quantity, 'unitMinor', e.unit_minor, 'extraMinor', e.unit_minor * e.quantity - e.paid_minor, 'currency', o.currency, 'newOrderId', e.new_order_id, 'status', r.status, 'revision', r.revision)) from engine.exchange e join engine.return_request r using (return_id) join engine.listing l on l.listing_id = e.listing_id left join engine.listing_variant v on v.variant_id = e.variant_id where r.order_id = p_order_id), '[]'); end $$;
create function public.voiceup_engine_market_send_exchange(p_return_id uuid, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare e engine.exchange; r engine.return_request; o engine.trade_order; d engine.order_detail; l engine.listing; v engine.listing_variant; n engine.trade_order; v_extra bigint;
begin
  select * into r from engine.return_request where return_id = p_return_id; select * into e from engine.exchange where return_id = p_return_id for update; if e.return_id is null then perform engine.fail('404', 'return_not_found'); end if; o := engine.my_order(r.order_id, 'seller'); select * into d from engine.order_detail where order_id = o.order_id;
  if e.new_order_id is not null then return jsonb_build_object('orderId', e.new_order_id); end if; if r.status <> 'approved' then perform engine.fail('422', 'return_step_not_allowed', r.status); end if;
  select * into l from engine.listing where listing_id = e.listing_id for update; if e.variant_id is not null then select * into v from engine.listing_variant where variant_id = e.variant_id for update; end if; if coalesce(v.stock, l.stock) < e.quantity then perform engine.fail('409', 'insufficient_stock', coalesce(v.stock, l.stock)::text); end if;
  v_extra := e.unit_minor * e.quantity - e.paid_minor;
  -- The old goods are back: the return closes and gives back what a cheaper choice leaves over.
  perform public.voiceup_engine_market_update_return(p_return_id, 'close', null, greatest(0, -v_extra), true, p_expected_revision);
  perform engine.as_person(o.buyer_account); n := engine.create_order(o.installation_id, o.buyer_account, o.membership_id, e.listing_id, null, l.title, e.quantity, greatest(0, v_extra), o.currency, o.territory, null, 'exchange:' || p_return_id); perform engine.as_person(engine.member_account(o.membership_id));
  insert into engine.order_detail (order_id, variant_id, variant_label, unit_minor, tax_bps, return_days, method, delivery_note, contact) values (n.order_id, e.variant_id, v.label, round(greatest(0, v_extra) / e.quantity::numeric), d.tax_bps, d.return_days, d.method, 'Exchange', d.contact);
  if e.variant_id is not null then update engine.listing_variant set stock = stock - e.quantity where variant_id = e.variant_id; end if; update engine.listing set stock = stock - e.quantity where listing_id = e.listing_id; update engine.exchange set new_order_id = n.order_id where return_id = p_return_id;
  perform engine.tell(o.buyer_account, o.installation_id, 'exchange_sent', n.order_id, l.title); return jsonb_build_object('orderId', n.order_id, 'extraMinor', v_extra);
end $$;
create function public.voiceup_engine_market_booking_way(p_order_id uuid) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller', 'operator');
begin return (select jsonb_build_object('way', way, 'extraMinor', extra_minor, 'detail', case when o.status in ('accepted', 'fulfilled', 'completed') or engine.owns_membership(o.membership_id) then detail end, 'pack', exists (select 1 from engine.pack_use where order_id = p_order_id)) from engine.booking_way where order_id = p_order_id); end $$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_ways', 'voiceup_engine_market_service_ways', 'voiceup_engine_market_book_way', 'voiceup_engine_market_buy_pack', 'voiceup_engine_market_my_packs', 'voiceup_engine_market_stop_pack', 'voiceup_engine_market_ready', 'voiceup_engine_market_need_now', 'voiceup_engine_market_take_now', 'voiceup_engine_market_exchange_choices', 'voiceup_engine_market_ask_exchange', 'voiceup_engine_market_exchange', 'voiceup_engine_market_send_exchange', 'voiceup_engine_market_booking_way']::text[])) or (n.nspname = 'engine' and p.proname = any(array['visit_back', 'packs_renew', 'now_fits']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_service_ways') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
