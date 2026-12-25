-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): prices and taxes by place, timed sales, customer groups, a held basket, prices shown in another
-- currency, and helpers of a marketplace with duties and an area of their own. Extends 20261224175000.
-- A tax rate is entered by people with its legal source; nothing here decides what the law asks. Prices stay in one currency: the other one is only shown.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.place_price (
  price_id uuid primary key default gen_random_uuid(), listing_id uuid not null references engine.listing(listing_id) on delete restrict, variant_id uuid references engine.listing_variant(variant_id) on delete restrict,
  territory text[] not null check (cardinality(territory) between 1 and 8), price_minor bigint not null check (price_minor between 1 and 1000000000000), unique nulls not distinct (listing_id, variant_id, territory)
);
create table engine.sale (listing_id uuid primary key references engine.listing(listing_id) on delete restrict, off_bps integer not null check (off_bps between 100 and 9000), starts_at timestamptz not null, ends_at timestamptz not null, check (ends_at > starts_at and ends_at <= starts_at + interval '1 year'));
create table engine.place_rule (
  rule_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 80),
  territory text[] not null check (cardinality(territory) between 1 and 8), category text[] not null default '{}', change_bps integer check (change_bps between -5000 and 10000), tax_bps integer check (tax_bps between 0 and 5000), tax_name text not null default '' check (char_length(tax_name) <= 40), tax_source text not null default '' check (char_length(tax_source) <= 300),
  active boolean not null default true, revision integer not null default 1, changed_by uuid not null references public.voiceup_accounts(account_id) on delete restrict, changed_at timestamptz not null default now(),
  check (change_bps is not null or tax_bps is not null), check (tax_bps is null or (char_length(btrim(tax_name)) > 0 and char_length(btrim(tax_source)) > 0))
);
create unique index place_rule_one_idx on engine.place_rule (installation_id, territory, category) where active;
create table engine.buyer_group (
  group_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 80), code text not null check (code ~ '^[A-Z0-9-]{4,24}$'),
  off_bps integer not null check (off_bps between 0 and 9000), category text[] not null default '{}', ask boolean not null default true, active boolean not null default true, unique (installation_id, code)
);
create table engine.buyer_group_member (
  group_id uuid not null references engine.buyer_group(group_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, status text not null check (status in ('waiting', 'in', 'out')), at timestamptz not null default now(), primary key (group_id, account_id)
);
create index buyer_group_member_idx on engine.buyer_group_member (account_id) where status = 'in';
create table engine.stock_hold (
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, listing_id uuid not null references engine.listing(listing_id) on delete restrict, variant_id uuid references engine.listing_variant(variant_id) on delete restrict,
  quantity integer not null check (quantity > 0), until timestamptz not null, again_from timestamptz not null, unique nulls not distinct (account_id, listing_id, variant_id)
);
create index stock_hold_idx on engine.stock_hold (listing_id, until);
create table engine.shown_rate (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, base text not null check (base ~ '^[A-Z]{3}$'), currency text not null check (currency ~ '^[A-Z]{3}$'), rate numeric not null check (rate > 0 and rate < 1000000), as_of date not null default current_date, primary key (installation_id, base, currency), check (base <> currency));
create table engine.staff_role (
  role_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 60),
  duties text[] not null check (cardinality(duties) between 1 and 7 and duties <@ array['listings', 'prices', 'help', 'cases', 'reviews', 'reports', 'money']), revision integer not null default 1, unique (installation_id, name)
);
create table engine.staff (
  staff_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, role_id uuid not null references engine.staff_role(role_id) on delete restrict, email text not null check (email = lower(btrim(email)) and char_length(email) between 5 and 254),
  account_id uuid references public.voiceup_accounts(account_id) on delete restrict, territory text[] not null default '{}', status text not null default 'invited' check (status in ('invited', 'active', 'declined', 'ended')), at timestamptz not null default now(), check ((status = 'invited') = (account_id is null) or status in ('declined', 'ended'))
);
create unique index staff_one_idx on engine.staff (installation_id, email) where status in ('invited', 'active');
create index staff_account_idx on engine.staff (account_id) where status = 'active';
do $$ declare t text; r text; begin
  foreach t in array array['place_price', 'sale', 'place_rule', 'buyer_group', 'buyer_group_member', 'stock_hold', 'shown_rate', 'staff_role', 'staff'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
alter table engine.trade_event drop constraint trade_event_subject_type_check;
alter table engine.trade_event add constraint trade_event_subject_type_check check (subject_type in ('application', 'profile', 'listing', 'requirement', 'quotation', 'order', 'marketplace'));
-- Whether the signed-in person may do a duty at a place: the marketplace's own administrator, or a helper with that duty whose area covers it.
create function engine.may(p_installation uuid, p_duty text, p_territory text[] default '{}') returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(engine.is_operator(p_installation) or exists (select 1 from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = p_installation and s.status = 'active' and s.account_id = engine.actor_account(auth.uid()) and p_duty = any(r.duties) and engine.covers(s.territory, p_territory)), false)
$$;
create function engine.has_duty(p_installation uuid, p_duty text) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(engine.is_operator(p_installation) or exists (select 1 from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = p_installation and s.status = 'active' and s.account_id = engine.actor_account(auth.uid()) and p_duty = any(r.duties)), false)
$$;
create function engine.require_duty(p_installation uuid, p_duty text) returns void language plpgsql stable set search_path = pg_catalog, engine as $$ begin if auth.uid() is null or not engine.has_duty(p_installation, p_duty) then perform engine.fail('404', 'marketplace_not_found'); end if; end $$;
create function engine.require_whole_duty(p_installation uuid, p_duty text) returns void language plpgsql stable set search_path = pg_catalog, engine as $$ begin if auth.uid() is null or not engine.may(p_installation, p_duty) then perform engine.fail('404', 'marketplace_not_found'); end if; end $$;

-- The one place where a price is worked out: the price for this place, then the quantity price, then the area's change, then the best single reduction. Reductions never add up.
create function engine.live_price(p_listing uuid, p_variant uuid, p_quantity integer, p_territory text[], p_account uuid) returns table (unit bigint, was bigint, tax_bps integer, tax_name text, why text) language sql stable set search_path = pg_catalog, engine as $$
  with l as (select x.*, coalesce(v.price_minor, x.price_minor) base, coalesce(t.tiers, '[]') tiers, coalesce(t.tax_bps, 0) own_tax from engine.listing x left join engine.listing_variant v on v.variant_id = p_variant left join engine.listing_terms t on t.listing_id = x.listing_id where x.listing_id = p_listing),
    here as (select l.*, (select p.price_minor from engine.place_price p where p.listing_id = p_listing and (p.variant_id is null or p.variant_id = p_variant) and p_territory is not null and engine.covers(p.territory, p_territory) and (p.variant_id is not null or p_variant is null) order by cardinality(p.territory) desc limit 1) place,
      (select r.change_bps from engine.place_rule r where r.installation_id = l.installation_id and r.active and r.change_bps is not null and p_territory is not null and engine.covers(r.territory, p_territory) and engine.covers(r.category, l.category) order by cardinality(r.territory) desc, cardinality(r.category) desc limit 1) change,
      g.tax_bps area_tax, g.tax_name area_name from l left join lateral (select r.tax_bps, r.tax_name from engine.place_rule r where r.installation_id = l.installation_id and r.active and r.tax_bps is not null and p_territory is not null and engine.covers(r.territory, p_territory) and engine.covers(r.category, l.category) order by cardinality(r.territory) desc, cardinality(r.category) desc limit 1) g on true),
    plain as (select h.*, greatest(1, round(engine.unit_price(coalesce(h.place, h.base), h.tiers, p_quantity) * (10000 + coalesce(h.change, 0)) / 10000.0))::bigint p from here h),
    best as (select p.*, engine.member_price(p.p, p.installation_id, p.membership_id, p_account) as_member,
      round(p.p * (10000 - coalesce((select s.off_bps from engine.sale s where s.listing_id = p_listing and now() between s.starts_at and s.ends_at), 0)) / 10000.0)::bigint on_sale,
      round(p.p * (10000 - coalesce((select max(g.off_bps) from engine.buyer_group g join engine.buyer_group_member m using (group_id) where m.account_id = p_account and m.status = 'in' and g.active and g.installation_id = p.installation_id and engine.covers(g.category, p.category)), 0)) / 10000.0)::bigint in_group from plain p)
  select least(b.p, b.as_member, b.on_sale, b.in_group), b.p, coalesce(b.area_tax, b.own_tax), coalesce(b.area_name, ''),
    case when least(b.as_member, b.on_sale, b.in_group) >= b.p then case when b.p <> engine.unit_price(b.base, b.tiers, p_quantity) then 'place' end when b.on_sale <= least(b.as_member, b.in_group) then 'sale' when b.as_member <= b.in_group then 'member' else 'group' end from best b
$$;
-- Pieces other people hold for a short while.
create function engine.held(p_listing uuid, p_variant uuid, p_account uuid) returns integer language sql stable set search_path = pg_catalog, engine as $$ select coalesce(sum(quantity), 0)::integer from engine.stock_hold where listing_id = p_listing and variant_id is not distinct from p_variant and account_id is distinct from p_account and until > now() $$;

create function public.voiceup_engine_market_prices(p_listing_ids uuid[], p_territory jsonb default null, p_variant_id uuid default null, p_quantity integer default 1) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('listingId', l.listing_id, 'unitMinor', p.unit, 'wasMinor', p.was, 'currency', l.currency, 'taxBps', p.tax_bps, 'taxName', nullif(p.tax_name, ''), 'why', p.why, 'until', case when p.why = 'sale' then (select s.ends_at from engine.sale s where s.listing_id = l.listing_id) end))), '[]')
  from (select * from engine.listing where listing_id = any(p_listing_ids[1:48]) and status = 'published') l cross join lateral engine.live_price(l.listing_id, p_variant_id, greatest(1, least(coalesce(p_quantity, 1), 100000)), case when jsonb_typeof(p_territory) = 'array' and jsonb_array_length(p_territory) > 0 then engine.text_path(p_territory) end, engine.actor_account(auth.uid())) p
  where engine.marketplace_live(l.installation_id)
$$;
create function public.voiceup_engine_market_pricing(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing;
begin
  select * into l from engine.listing where listing_id = p_listing_id; if not found or not engine.owns_membership(l.membership_id) then perform engine.fail('404', 'listing_not_found'); end if;
  return jsonb_build_object('prices', coalesce((select jsonb_agg(jsonb_build_object('variantId', variant_id, 'territory', to_jsonb(territory), 'priceMinor', price_minor) order by territory, variant_id) from engine.place_price where listing_id = p_listing_id), '[]'), 'sale', (select jsonb_build_object('offBps', off_bps, 'startsAt', starts_at, 'endsAt', ends_at) from engine.sale where listing_id = p_listing_id));
end $$;
create function public.voiceup_engine_market_save_place_prices(p_listing_id uuid, p_prices jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null); x jsonb; v_place text[];
begin
  if jsonb_typeof(p_prices) is distinct from 'array' or jsonb_array_length(p_prices) > 100 then perform engine.fail('400', 'invalid_price'); end if;
  delete from engine.place_price where listing_id = p_listing_id;
  for x in select e from jsonb_array_elements(p_prices) e loop
    perform engine.only_keys(x, array['variantId', 'territory', 'priceMinor']); v_place := engine.text_path(x -> 'territory');
    if not engine.territory_valid(v_place) or cardinality(v_place) = 0 or not engine.overlaps(l.territory, v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
    if x ->> 'variantId' is not null and not exists (select 1 from engine.listing_variant where variant_id::text = x ->> 'variantId' and listing_id = p_listing_id) then perform engine.fail('400', 'invalid_price'); end if;
    begin insert into engine.place_price (listing_id, variant_id, territory, price_minor) values (p_listing_id, (x ->> 'variantId')::uuid, v_place, (x ->> 'priceMinor')::bigint);
    exception when unique_violation then perform engine.fail('409', 'place_twice'); when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_price'); end;
  end loop;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, 'place_prices', jsonb_build_object('prices', p_prices)); return jsonb_build_object('saved', jsonb_array_length(p_prices));
end $$;
create function public.voiceup_engine_market_save_sale(p_listing_id uuid, p_off_bps integer, p_starts_at timestamptz, p_ends_at timestamptz) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null);
begin
  if p_off_bps is null then delete from engine.sale where listing_id = p_listing_id;
  else
    if p_ends_at < now() then perform engine.fail('400', 'invalid_sale'); end if;
    begin insert into engine.sale values (p_listing_id, p_off_bps, coalesce(p_starts_at, now()), p_ends_at) on conflict (listing_id) do update set off_bps = excluded.off_bps, starts_at = excluded.starts_at, ends_at = excluded.ends_at;
    exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_sale'); end;
  end if;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, 'sale', jsonb_build_object('offBps', p_off_bps, 'endsAt', p_ends_at)); return jsonb_build_object('saved', true);
end $$;

create function public.voiceup_engine_market_place_rules(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_duty(p_installation_id, 'prices');
  return coalesce((select jsonb_agg(jsonb_build_object('ruleId', r.rule_id, 'name', r.name, 'territory', to_jsonb(r.territory), 'category', to_jsonb(r.category), 'changeBps', r.change_bps, 'taxBps', r.tax_bps, 'taxName', r.tax_name, 'taxSource', r.tax_source, 'revision', r.revision, 'changedAt', r.changed_at, 'mine', engine.may(p_installation_id, 'prices', r.territory)) order by r.territory, r.category) from engine.place_rule r where r.installation_id = p_installation_id and r.active), '[]');
end $$;
create function public.voiceup_engine_market_save_place_rule(p_installation_id uuid, p_rule_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.place_rule; v_place text[]; v_category text[]; v_me uuid := engine.actor_account(auth.uid());
begin
  perform engine.require_duty(p_installation_id, 'prices');
  if p_rule_id is not null then
    select * into r from engine.place_rule where rule_id = p_rule_id and installation_id = p_installation_id and active for update; if not found then perform engine.fail('404', 'rule_not_found'); end if;
    if not engine.may(p_installation_id, 'prices', r.territory) then perform engine.fail('403', 'outside_your_area'); end if; if r.revision is distinct from p_expected_revision then perform engine.fail('409', 'rule_revision_conflict', r.revision::text); end if;
    if p_input is null then update engine.place_rule set active = false, revision = revision + 1, changed_by = v_me, changed_at = now() where rule_id = p_rule_id; perform engine.log_trade(p_installation_id, 'marketplace', p_installation_id, 'place_rule_ended', to_jsonb(r)); return jsonb_build_object('ended', true); end if;
  end if;
  perform engine.only_keys(p_input, array['name', 'territory', 'category', 'changeBps', 'taxBps', 'taxName', 'taxSource']); v_place := engine.text_path(p_input -> 'territory'); v_category := case when p_input ? 'category' then engine.text_path(p_input -> 'category') else '{}' end;
  if cardinality(v_place) = 0 or not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
  if not engine.may(p_installation_id, 'prices', v_place) then perform engine.fail('403', 'outside_your_area'); end if;
  if not exists (select 1 from engine.licence_grant g where g.installation_id = p_installation_id and g.membership_id is null and g.status = 'active' and engine.overlaps(g.territory, v_place) and engine.overlaps(g.category, v_category)) then perform engine.fail('422', 'outside_the_licence'); end if;
  begin
    if p_rule_id is null then insert into engine.place_rule (installation_id, name, territory, category, change_bps, tax_bps, tax_name, tax_source, changed_by) values (p_installation_id, btrim(p_input ->> 'name'), v_place, v_category, (p_input ->> 'changeBps')::integer, (p_input ->> 'taxBps')::integer, btrim(coalesce(p_input ->> 'taxName', '')), btrim(coalesce(p_input ->> 'taxSource', '')), v_me) returning * into r;
    else update engine.place_rule set name = btrim(p_input ->> 'name'), territory = v_place, category = v_category, change_bps = (p_input ->> 'changeBps')::integer, tax_bps = (p_input ->> 'taxBps')::integer, tax_name = btrim(coalesce(p_input ->> 'taxName', '')), tax_source = btrim(coalesce(p_input ->> 'taxSource', '')), revision = revision + 1, changed_by = v_me, changed_at = now() where rule_id = p_rule_id returning * into r; end if;
  exception when unique_violation then perform engine.fail('409', 'rule_exists'); when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_rule'); end;
  -- Kept with the marketplace's history: who set which price change or tax, where, and when.
  perform engine.log_trade(p_installation_id, 'marketplace', p_installation_id, 'place_rule_saved', to_jsonb(r)); return jsonb_build_object('ruleId', r.rule_id, 'revision', r.revision);
end $$;

create function public.voiceup_engine_market_groups(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v_admin boolean := engine.is_operator(p_installation_id);
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object('mine', coalesce((select jsonb_agg(jsonb_build_object('groupId', g.group_id, 'name', g.name, 'offBps', g.off_bps, 'status', m.status)) from engine.buyer_group g join engine.buyer_group_member m using (group_id) where g.installation_id = p_installation_id and m.account_id = v_me and m.status <> 'out' and g.active), '[]'),
    'groups', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('groupId', g.group_id, 'name', g.name, 'code', g.code, 'offBps', g.off_bps, 'category', to_jsonb(g.category), 'ask', g.ask, 'active', g.active, 'members', (select count(*) from engine.buyer_group_member m where m.group_id = g.group_id and m.status = 'in'),
      'waiting', coalesce((select jsonb_agg(jsonb_build_object('accountId', m.account_id, 'email', engine.account_email(m.account_id)) order by m.at) from engine.buyer_group_member m where m.group_id = g.group_id and m.status = 'waiting'), '[]')) order by g.name) from engine.buyer_group g where g.installation_id = p_installation_id), '[]') end);
end $$;
create function public.voiceup_engine_market_save_group(p_installation_id uuid, p_group_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare g engine.buyer_group;
begin
  perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['name', 'code', 'offBps', 'category', 'ask', 'active']);
  begin
    if p_group_id is null then insert into engine.buyer_group (installation_id, name, code, off_bps, category, ask) values (p_installation_id, btrim(p_input ->> 'name'), upper(btrim(p_input ->> 'code')), (p_input ->> 'offBps')::integer, case when p_input ? 'category' then engine.text_path(p_input -> 'category') else '{}' end, coalesce((p_input ->> 'ask')::boolean, true)) returning * into g;
    else update engine.buyer_group set name = btrim(p_input ->> 'name'), off_bps = (p_input ->> 'offBps')::integer, ask = coalesce((p_input ->> 'ask')::boolean, ask), active = coalesce((p_input ->> 'active')::boolean, active) where group_id = p_group_id and installation_id = p_installation_id returning * into g; end if;
  exception when unique_violation then perform engine.fail('409', 'code_taken'); when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_group'); end;
  if g.group_id is null then perform engine.fail('404', 'group_not_found'); end if; return jsonb_build_object('groupId', g.group_id);
end $$;
create function public.voiceup_engine_market_join_group(p_installation_id uuid, p_code text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); g engine.buyer_group; m engine.buyer_group_member;
begin
  perform engine.require_trading(p_installation_id, 'listings');
  -- Wrong codes are counted on the person's own attempts, so codes cannot be guessed one after another.
  if (select count(*) from engine.trade_event where subject_id = p_installation_id and actor = auth.uid() and action = 'group_code_wrong' and created_at > now() - interval '1 hour') >= 10 then perform engine.fail('429', 'too_many_tries'); end if;
  select * into g from engine.buyer_group where installation_id = p_installation_id and code = upper(btrim(coalesce(p_code, ''))) and active;
  if not found then perform engine.log_trade(p_installation_id, 'marketplace', p_installation_id, 'group_code_wrong'); return jsonb_build_object('status', 'unknown'); end if;
  select * into m from engine.buyer_group_member where group_id = g.group_id and account_id = v_me; if m.status = 'out' then return jsonb_build_object('status', 'unknown'); end if;
  if m.group_id is null then insert into engine.buyer_group_member values (g.group_id, v_me, case when g.ask then 'waiting' else 'in' end) returning * into m; if g.ask then perform engine.tell_operators(p_installation_id, 'group_waiting', g.group_id, g.name); end if; end if;
  return jsonb_build_object('status', m.status, 'name', g.name);
end $$;
create function public.voiceup_engine_market_group_step(p_group_id uuid, p_account_id uuid, p_in boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare g engine.buyer_group;
begin
  select * into g from engine.buyer_group where group_id = p_group_id; if not found or not engine.is_operator(g.installation_id) or p_in is null then perform engine.fail('404', 'group_not_found'); end if;
  update engine.buyer_group_member set status = case when p_in then 'in' else 'out' end, at = now() where group_id = p_group_id and account_id = p_account_id; if not found then perform engine.fail('404', 'group_not_found'); end if;
  if p_in then perform engine.tell(p_account_id, g.installation_id, 'group_in', p_group_id, g.name); end if; return jsonb_build_object('in', p_in);
end $$;

-- The basket's goods are kept for a quarter of an hour while the buyer writes the address. Not again within the next half hour, so nobody can keep goods away from others.
create function public.voiceup_engine_market_hold(p_installation_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); i record; v_until timestamptz; n integer := 0;
begin
  perform engine.require_trading(p_installation_id, 'listings'); perform 1 from engine.listing where listing_id in (select listing_id from engine.cart_item where account_id = v_me and installation_id = p_installation_id) order by listing_id for update;
  delete from engine.stock_hold where account_id = v_me and again_from < now();
  for i in select c.*, case when c.variant_id is null then l.stock else v.stock end stock from engine.cart_item c join engine.listing l using (listing_id) left join engine.listing_variant v on v.variant_id = c.variant_id where c.account_id = v_me and c.installation_id = p_installation_id and l.stock is not null loop
    if i.stock - engine.held(i.listing_id, i.variant_id, v_me) >= i.quantity then
      insert into engine.stock_hold values (v_me, i.listing_id, i.variant_id, i.quantity, now() + interval '15 minutes', now() + interval '45 minutes') on conflict (account_id, listing_id, variant_id) do update set quantity = least(excluded.quantity, engine.stock_hold.quantity); n := n + 1;
    end if;
  end loop;
  select min(until) into v_until from engine.stock_hold where account_id = v_me and until > now(); return jsonb_build_object('held', n, 'until', v_until);
end $$;

create function public.voiceup_engine_market_rates(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$ select coalesce(jsonb_agg(jsonb_build_object('base', base, 'currency', currency, 'rate', rate, 'asOf', as_of) order by currency), '[]') from engine.shown_rate where installation_id = p_installation_id and engine.marketplace_live(p_installation_id) $$;
create function public.voiceup_engine_market_save_rates(p_installation_id uuid, p_base text, p_rates jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id); if jsonb_typeof(p_rates) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_rates)) > 12 then perform engine.fail('400', 'invalid_rate'); end if;
  delete from engine.shown_rate where installation_id = p_installation_id and base = p_base;
  begin insert into engine.shown_rate (installation_id, base, currency, rate) select p_installation_id, p_base, key, value::numeric from jsonb_each_text(p_rates); exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_rate'); end;
  return jsonb_build_object('saved', true);
end $$;

create function public.voiceup_engine_market_staff(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return jsonb_build_object('roles', coalesce((select jsonb_agg(jsonb_build_object('roleId', role_id, 'name', name, 'duties', to_jsonb(duties), 'revision', revision) order by name) from engine.staff_role where installation_id = p_installation_id), '[]'),
    'people', coalesce((select jsonb_agg(jsonb_build_object('staffId', s.staff_id, 'email', s.email, 'roleId', s.role_id, 'role', r.name, 'territory', to_jsonb(s.territory), 'status', s.status) order by s.status, s.email) from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = p_installation_id and s.status in ('invited', 'active')), '[]'));
end $$;
create function public.voiceup_engine_market_save_role(p_installation_id uuid, p_role_id uuid, p_name text, p_duties text[], p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.staff_role;
begin
  perform engine.require_operator(p_installation_id);
  if p_role_id is not null and p_duties is null then delete from engine.staff_role x where x.role_id = p_role_id and x.installation_id = p_installation_id and not exists (select 1 from engine.staff s where s.role_id = x.role_id); if not found then perform engine.fail('422', 'role_in_use'); end if; return jsonb_build_object('removed', true); end if;
  begin
    if p_role_id is null then insert into engine.staff_role (installation_id, name, duties) values (p_installation_id, btrim(p_name), p_duties) returning * into r;
    else update engine.staff_role set name = btrim(p_name), duties = p_duties, revision = revision + 1 where role_id = p_role_id and installation_id = p_installation_id and revision = p_expected_revision returning * into r; if not found then perform engine.fail('409', 'role_revision_conflict'); end if; end if;
  exception when unique_violation then perform engine.fail('409', 'name_taken'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_role'); end;
  perform engine.log_trade(p_installation_id, 'marketplace', p_installation_id, 'staff_role', to_jsonb(r)); return jsonb_build_object('roleId', r.role_id, 'revision', r.revision);
end $$;
create function public.voiceup_engine_market_add_staff(p_installation_id uuid, p_email text, p_role_id uuid, p_territory jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_place text[] := engine.text_path(p_territory); s engine.staff;
begin
  perform engine.require_operator(p_installation_id); if not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
  if not exists (select 1 from engine.staff_role where role_id = p_role_id and installation_id = p_installation_id) then perform engine.fail('404', 'role_not_found'); end if;
  if (select count(*) from engine.staff where installation_id = p_installation_id and status in ('invited', 'active')) >= 200 then perform engine.fail('429', 'too_many_people'); end if;
  begin insert into engine.staff (installation_id, role_id, email, territory) values (p_installation_id, p_role_id, lower(btrim(coalesce(p_email, ''))), v_place) returning * into s; exception when unique_violation then perform engine.fail('409', 'person_there_already'); when check_violation then perform engine.fail('400', 'invalid_email'); end;
  perform engine.log_trade(p_installation_id, 'marketplace', p_installation_id, 'staff_invited', jsonb_build_object('staffId', s.staff_id, 'roleId', p_role_id, 'territory', v_place)); return jsonb_build_object('staffId', s.staff_id);
end $$;
create function public.voiceup_engine_market_end_staff(p_staff_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.staff;
begin
  select * into s from engine.staff where staff_id = p_staff_id for update; if not found or not (engine.is_operator(s.installation_id) or s.account_id = engine.actor_account(auth.uid())) then perform engine.fail('404', 'person_not_found'); end if;
  update engine.staff set status = 'ended', at = now() where staff_id = p_staff_id; perform engine.log_trade(s.installation_id, 'marketplace', s.installation_id, 'staff_ended', jsonb_build_object('staffId', p_staff_id)); return jsonb_build_object('ended', true);
end $$;
create function public.voiceup_engine_market_my_duties(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object('invitations', coalesce((select jsonb_agg(jsonb_build_object('staffId', s.staff_id, 'role', r.name, 'duties', to_jsonb(r.duties), 'territory', to_jsonb(s.territory))) from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = p_installation_id and s.status = 'invited' and s.email = engine.my_verified_email()), '[]'),
    'work', coalesce((select jsonb_agg(jsonb_build_object('staffId', s.staff_id, 'role', r.name, 'duties', to_jsonb(r.duties), 'territory', to_jsonb(s.territory))) from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = p_installation_id and s.status = 'active' and s.account_id = engine.actor_account(auth.uid())), '[]'));
end $$;
create function public.voiceup_engine_market_answer_staff(p_staff_id uuid, p_accept boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.staff; v_me uuid := engine.actor_account(auth.uid());
begin
  select * into s from engine.staff where staff_id = p_staff_id and status = 'invited' and email = engine.my_verified_email() for update; if not found or v_me is null or p_accept is null then perform engine.fail('404', 'person_not_found'); end if;
  update engine.staff set status = case when p_accept then 'active' else 'declined' end, account_id = v_me, at = now() where staff_id = p_staff_id; perform engine.tell_operators(s.installation_id, 'staff_answer', p_staff_id, s.email); return jsonb_build_object('active', p_accept);
end $$;

-- Which news concerns which duty.
create function engine.duty_of(p_kind text) returns text language sql immutable set search_path = pg_catalog as $$ select case when p_kind like 'media_%' or p_kind like 'listing_%' then 'listings' when p_kind like 'help_%' then 'help' when p_kind like 'dispute_%' then 'cases' when p_kind like 'review_%' then 'reviews' end $$;
create or replace function engine.tell_operators(p_installation uuid, p_kind text, p_subject uuid, p_title text) returns void language sql set search_path = pg_catalog, engine as $$
  select engine.tell(x.account_id, p_installation, p_kind, p_subject, p_title) from (select m.account_id from engine.membership m where m.installation_id = p_installation and m.role_key = 'installation-admin' and m.status = 'active'
    union select s.account_id from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = p_installation and s.status = 'active' and engine.duty_of(p_kind) = any(r.duties)) x
$$;
create or replace function engine.my_goods(p_listing uuid, out l engine.listing, out side text) language plpgsql stable set search_path = pg_catalog, engine as $$
begin
  select * into l from engine.listing where listing_id = p_listing;
  side := case when l.listing_id is null then null when engine.owns_membership(l.membership_id) then 'seller' when engine.may(l.installation_id, 'listings', l.territory) then 'operator' end;
end $$;
create or replace function public.voiceup_engine_market_media_waiting(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_duty(p_installation_id, 'listings');
  return coalesce((select jsonb_agg(x.r order by x.at) from (
    select jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'seller', p.display_name, 'mediaId', m.media_id, 'kind', m.kind, 'mime', m.mime, 'paper', m.title, 'number', m.number, 'issuer', m.issuer, 'validUntil', m.valid_until) r, m.added_at at from engine.listing_media m join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where l.installation_id = p_installation_id and m.status = 'waiting' and (l.status = 'published' or m.kind = 'paper') and engine.may(p_installation_id, 'listings', l.territory)
    union all select jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'seller', p.display_name, 'kind', 'words', 'words', w.waiting), w.updated_at from engine.listing_words w join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where l.installation_id = p_installation_id and w.waiting is not null and l.status = 'published' and engine.may(p_installation_id, 'listings', l.territory)
    order by at limit 60) x), '[]');
end $$;
create or replace function public.voiceup_engine_market_listings(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_staff boolean := engine.has_duty(p_installation_id, 'listings');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'membershipId', l.membership_id, 'seller', p.display_name, 'verified', p.verified_at is not null,
      'kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'priceMinor', l.price_minor,
      'currency', l.currency, 'stock', l.stock, 'status', l.status, 'reviewNote', l.review_note, 'mine', engine.owns_membership(l.membership_id), 'revision', l.revision) order by l.status = 'pending' desc, l.updated_at desc)
    from engine.listing l join engine.participant_profile p using (membership_id)
    where l.installation_id = p_installation_id and (v_admin or engine.owns_membership(l.membership_id) or (v_staff and engine.may(p_installation_id, 'listings', l.territory)))), '[]');
end $$;
create or replace function public.voiceup_engine_market_review_listing(p_listing_id uuid, p_expected_revision integer, p_publish boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; v_status text := case when p_publish then 'published' else 'rejected' end;
begin
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found or not engine.may(l.installation_id, 'listings', l.territory) then perform engine.fail('404', 'listing_not_found'); end if;
  if l.revision is distinct from p_expected_revision then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
  if l.status not in ('pending', 'published') or p_publish is null then perform engine.fail('422', 'listing_not_reviewable', l.status); end if;
  if not p_publish and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if p_publish then
    perform engine.require_trading(l.installation_id, 'listings');
    perform engine.require_right(l.installation_id, l.membership_id, l.territory, l.category);
  end if;
  update engine.listing set status = v_status, review_note = nullif(btrim(coalesce(p_note, '')), ''), revision = revision + 1, updated_at = now() where listing_id = p_listing_id;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, v_status, jsonb_build_object('note', p_note));
  return jsonb_build_object('listingId', p_listing_id, 'status', v_status, 'revision', l.revision + 1);
end $$;
create or replace function public.voiceup_engine_market_reviews(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.may(p_installation_id, 'reviews');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('orderId', v.order_id, 'title', o.title, 'seller', p.display_name, 'rating', v.rating, 'body', v.body, 'reply', v.reply, 'reported', v.reported, 'status', v.status, 'at', v.created_at, 'mine', engine.owns_membership(v.membership_id))
      order by v.reported is not null and v.status = 'published' desc, v.created_at desc)
    from (select * from engine.review where installation_id = p_installation_id and (v_admin or engine.owns_membership(membership_id)) order by created_at desc limit 200) v join engine.trade_order o using (order_id) join engine.participant_profile p on p.membership_id = v.membership_id), '[]');
end $$;
create or replace function public.voiceup_engine_market_moderate_review(p_order_id uuid, p_action text, p_text text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v engine.review; v_seller boolean; v_admin boolean;
begin
  select * into v from engine.review where order_id = p_order_id for update;
  v_seller := coalesce(engine.owns_membership(v.membership_id), false); v_admin := engine.may(v.installation_id, 'reviews');
  if v.order_id is null or not (v_seller or v_admin) then perform engine.fail('404', 'review_not_found'); end if;
  if char_length(btrim(coalesce(p_text, ''))) not between 1 and 1000 then perform engine.fail('400', 'reason_required'); end if;
  if v_seller and p_action = 'reply' and v.reply is null then update engine.review set reply = btrim(p_text) where order_id = p_order_id;
  elsif v_seller and p_action = 'report' and v.reported is null then update engine.review set reported = left(btrim(p_text), 500) where order_id = p_order_id; perform engine.tell_operators(v.installation_id, 'review_reported', p_order_id, left(v.body, 80));
  elsif v_admin and p_action = 'hide' and v.status = 'published' then update engine.review set status = 'hidden', hidden_reason = btrim(p_text) where order_id = p_order_id;
  elsif v_admin and p_action = 'show' and v.status = 'hidden' then update engine.review set status = 'published', hidden_reason = null where order_id = p_order_id;
  else perform engine.fail('422', 'review_step_not_allowed'); end if;
  perform engine.log_trade(v.installation_id, 'order', p_order_id, 'review_' || p_action, jsonb_build_object('text', btrim(p_text)));
  return jsonb_build_object('orderId', p_order_id, 'action', p_action);
end $$;
create or replace function public.voiceup_engine_market_open_disputes(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not (engine.is_installation_admin_any_state(auth.uid(), p_installation_id) or engine.has_duty(p_installation_id, 'cases')) then perform engine.fail('404', 'marketplace_not_found'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('disputeId', d.dispute_id, 'orderId', o.order_id, 'title', o.title, 'openedBy', d.opened_by, 'reason', d.reason, 'dueAt', d.due_at, 'late', d.due_at < now()) order by d.due_at)
    from engine.dispute d join engine.trade_order o using (order_id) where o.installation_id = p_installation_id and d.status = 'open' and (engine.is_installation_admin_any_state(auth.uid(), p_installation_id) or engine.may(p_installation_id, 'cases', o.territory))), '[]');
end $$;
create or replace function engine.order_side(o engine.trade_order) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case when o.buyer_account = engine.actor_account(auth.uid()) then 'buyer' when engine.owns_membership(o.membership_id) then 'seller'
    when engine.may(o.installation_id, 'cases', o.territory) and exists (select 1 from engine.dispute d where d.order_id = o.order_id) then 'operator' end
$$;
create or replace function public.voiceup_engine_market_help(p_installation_id uuid, p_desk boolean, p_status text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); s engine.help_setting;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; if p_desk then perform engine.require_whole_duty(p_installation_id, 'help'); end if;
  select * into s from engine.help_setting where installation_id = p_installation_id;
  return jsonb_build_object('topics', coalesce(s.topics, '[]'), 'answerHours', coalesce(s.answer_hours, 48),
    'requests', coalesce((select jsonb_agg(engine.help_json(h, coalesce(p_desk, false)) order by h.status = 'solved', h.status <> 'open', h.urgent desc, h.waits_since, h.created_at desc) from (select * from engine.help_request q where q.installation_id = p_installation_id and (p_desk or q.account_id = v_me) and (p_status is null or q.status = p_status) order by q.status = 'solved', q.created_at desc limit 200) h), '[]'))
    || case when p_desk then jsonb_build_object('figures', (select jsonb_build_object('open', count(*) filter (where status = 'open'), 'late', count(*) filter (where status = 'open' and waits_since < now() - make_interval(hours => coalesce(s.answer_hours, 48))), 'medianHours', round((percentile_cont(0.5) within group (order by extract(epoch from first_answer_at - created_at)) / 3600)::numeric, 1), 'rating', round(avg(rating), 1)) from engine.help_request where installation_id = p_installation_id and created_at > now() - interval '90 days')) else '{}' end;
end $$;
create or replace function engine.my_help(p_request uuid) returns engine.help_request language plpgsql set search_path = pg_catalog, engine as $$
declare h engine.help_request;
begin
  select * into h from engine.help_request where request_id = p_request for update;
  if not found or auth.uid() is null or not (h.account_id = engine.actor_account(auth.uid()) or engine.may(h.installation_id, 'help')) then perform engine.fail('404', 'request_not_found'); end if; return h;
end $$;
create or replace function public.voiceup_engine_market_help_step(p_request_id uuid, p_step text, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.help_request := engine.my_help(p_request_id); v_me uuid := engine.actor_account(auth.uid()); v_own boolean := h.account_id = v_me; v_desk boolean := engine.may(h.installation_id, 'help') and not v_own; v_body text := btrim(coalesce(p_input ->> 'body', ''));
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
create or replace function public.voiceup_engine_market_help_messages(p_request_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.help_request := engine.my_help(p_request_id); v_desk boolean := engine.may(h.installation_id, 'help') and h.account_id is distinct from engine.actor_account(auth.uid());
begin
  -- Notes among helpers never reach the person who asked, not even as a gap.
  return engine.help_json(h, v_desk) || jsonb_build_object('messages', (select jsonb_agg(jsonb_build_object('desk', m.by_desk, 'internal', m.internal, 'body', m.body, 'at', m.at) order by m.message_id) from engine.help_message m where m.request_id = p_request_id and (v_desk or not m.internal)));
end $$;
create or replace function public.voiceup_engine_market_report(p_installation_id uuid, p_from timestamptz, p_to timestamptz, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_member uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then perform engine.fail('400', 'invalid_period'); end if;
  if p_own then v_member := engine.coupon_member(p_installation_id); if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  elsif not (engine.is_installation_admin_any_state(auth.uid(), p_installation_id) or engine.may(p_installation_id, 'reports')) then perform engine.fail('404', 'marketplace_not_found'); end if;
  return engine.trade_report(p_installation_id, v_member, p_from, p_to);
end $$;
create or replace function public.voiceup_engine_market_accounts(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.is_installation_admin_any_state(auth.uid(), p_installation_id) or engine.may(p_installation_id, 'money'); v_me uuid := engine.coupon_member(p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object(
    'sellers', coalesce((select jsonb_agg(jsonb_build_object('membershipId', x.membership_id, 'seller', p.display_name, 'currency', x.currency, 'commissionMinor', x.commission, 'couponsMinor', x.coupons, 'settledMinor', x.settled, 'owedMinor', x.owed, 'mine', x.membership_id = v_me) order by p.display_name, x.currency)
      from (select membership_id, currency, sum(amount_minor) owed, coalesce(sum(amount_minor) filter (where kind like 'commission%'), 0) commission, -coalesce(sum(amount_minor) filter (where kind like 'coupon%'), 0) coupons, -coalesce(sum(amount_minor) filter (where kind = 'settlement'), 0) settled
        from engine.ledger_entry where installation_id = p_installation_id and account = 'seller' and (v_admin or membership_id = v_me) group by 1, 2) x join engine.participant_profile p using (membership_id)), '[]'),
    'saas', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('currency', x.currency, 'owedMinor', x.owed, 'settledMinor', x.settled)) from (select currency, sum(amount_minor) owed, -coalesce(sum(amount_minor) filter (where kind = 'settlement'), 0) settled
        from engine.ledger_entry where installation_id = p_installation_id and account = 'saas' group by 1) x), '[]') end,
    'entries', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'account', e.account, 'seller', p.display_name, 'kind', e.kind, 'title', o.title, 'amountMinor', e.amount_minor, 'currency', e.currency, 'reference', e.reference) order by e.entry_id desc)
      from (select * from engine.ledger_entry where installation_id = p_installation_id and (v_admin or (account = 'seller' and membership_id = v_me)) order by entry_id desc limit 200) e left join engine.participant_profile p using (membership_id) left join engine.trade_order o on o.order_id = e.order_id), '[]'),
    'business', (select jsonb_build_object('legalName', b.legal_name, 'address', b.address, 'taxId', b.tax_id, 'prefix', b.prefix, 'yearStarts', b.year_starts) from engine.seller_business b where b.membership_id = v_me));
end $$;
create or replace function public.voiceup_engine_market_record_settlement(p_installation_id uuid, p_membership_id uuid, p_amount_minor bigint, p_currency text, p_reference text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_account text := case when p_membership_id is null then 'saas' else 'seller' end; v_business uuid; x engine.ledger_entry;
begin
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  if v_business is null or not coalesce(case v_account when 'seller' then engine.is_installation_admin_any_state(auth.uid(), p_installation_id) or engine.may(p_installation_id, 'money') else engine.saas_can(auth.uid(), v_business, 'commerce') end, false)
     or (v_account = 'seller' and not exists (select 1 from engine.participant_profile where membership_id = p_membership_id and installation_id = p_installation_id)) then perform engine.fail('404', 'account_not_found'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_amount_minor is null or p_amount_minor = 0 or abs(p_amount_minor) > 1000000000000 or p_currency !~ '^[A-Z]{3}$' or char_length(btrim(coalesce(p_reference, ''))) not between 1 and 120 then perform engine.fail('400', 'invalid_settlement'); end if;
  insert into engine.ledger_entry (installation_id, account, membership_id, kind, source_key, amount_minor, currency, reference, recorded_by)
  values (p_installation_id, v_account, p_membership_id, 'settlement', coalesce(p_membership_id::text, 'saas') || ':' || p_idempotency_key, -p_amount_minor, p_currency, btrim(p_reference), auth.uid()) on conflict (installation_id, account, kind, source_key) do nothing returning * into x;
  return jsonb_build_object('recorded', x.entry_id is not null);
end $$;
create or replace function engine.price_cart(p_installation uuid, p_account uuid, p_territory text[], p_code text, p_methods jsonb) returns jsonb language plpgsql stable
set search_path = pg_catalog, engine as $$
declare v_lines jsonb; c engine.coupon; v_eligible bigint := 0; v_off bigint := 0; v_coupon_problem text; v_shares jsonb; v_goods bigint; v_delivery bigint; v_currency text; v_uses integer; v_mine integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('listingId', x.listing_id, 'variantId', x.variant_id, 'title', x.title, 'option', x.label, 'kind', x.kind, 'membershipId', x.membership_id, 'seller', x.display_name,
      'category', to_jsonb(x.category), 'quantity', x.quantity, 'minQuantity', x.min_quantity, 'stock', x.left_in_stock, 'unitMinor', x.unit, 'wasMinor', x.was, 'why', x.why, 'grossMinor', x.unit * x.quantity, 'currency', x.currency, 'taxBps', x.tax_bps,
      'returnDays', x.return_days, 'problem', x.problem) order by x.display_name, x.membership_id, x.added_at, x.listing_id, x.variant_id), '[]') into v_lines
  from (
    select i.listing_id, i.variant_id, i.quantity, i.added_at, l.title, l.kind, l.membership_id, l.category, l.currency, p.display_name, v.label, coalesce(t.min_quantity, 1) min_quantity,
      lp.tax_bps, coalesce(t.return_days, 0) return_days, case when i.variant_id is null then l.stock else v.stock end - engine.held(i.listing_id, i.variant_id, p_account) left_in_stock,
      lp.unit, lp.was, lp.why,
      case when l.status <> 'published' or m.status <> 'active' or (i.variant_id is not null and not v.active) or (i.variant_id is null and exists (select 1 from engine.listing_variant o where o.listing_id = l.listing_id and o.active))
          or exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id) or exists (select 1 from engine.rental_terms h where h.listing_id = l.listing_id) or not engine.marketplace_feature(p_installation, 'listings') then 'unavailable'
        when p_territory is not null and not (engine.covers(l.territory, p_territory) and engine.participant_covers(p_installation, l.membership_id, p_territory, l.category)
          and engine.membership_scope_covers(l.membership_id, p_territory)) then 'not_delivered_here'
        when i.quantity < coalesce(t.min_quantity, 1) then 'min_quantity'
        when case when i.variant_id is null then l.stock else v.stock end - engine.held(i.listing_id, i.variant_id, p_account) < i.quantity then 'insufficient_stock' end problem
    from engine.cart_item i join engine.listing l using (listing_id) join engine.participant_profile p on p.membership_id = l.membership_id join engine.membership m on m.membership_id = l.membership_id
      left join engine.listing_variant v on v.variant_id = i.variant_id left join engine.listing_terms t on t.listing_id = l.listing_id cross join lateral engine.live_price(i.listing_id, i.variant_id, i.quantity, p_territory, p_account) lp
    where i.installation_id = p_installation and i.account_id = p_account) x;
  v_currency := v_lines -> 0 ->> 'currency';
  if nullif(btrim(coalesce(p_code, '')), '') is not null then
    select * into c from engine.coupon where installation_id = p_installation and code = upper(btrim(p_code)) and status = 'active' and starts_at <= now() and (ends_at is null or ends_at > now());
    if not found then v_coupon_problem := 'coupon_not_found';
    else
      select coalesce(sum((l ->> 'grossMinor')::bigint), 0) into v_eligible from jsonb_array_elements(v_lines) l where l ->> 'problem' is null
        and (c.membership_id is null or (l ->> 'membershipId')::uuid = c.membership_id) and engine.covers(c.category, array(select jsonb_array_elements_text(l -> 'category')));
      -- A use counts while anything bought with it still stands.
      select count(*), count(*) filter (where k.buyer_account = p_account) into v_uses, v_mine from engine.checkout k where k.coupon_id = c.coupon_id
        and exists (select 1 from engine.order_detail d join engine.trade_order o using (order_id) where d.checkout_id = k.checkout_id and o.status <> 'cancelled');
      v_coupon_problem := case when v_eligible = 0 or (c.currency is not null and c.currency <> v_currency) then 'coupon_not_applicable' when v_eligible < c.min_minor then 'coupon_minimum'
        when v_uses >= c.max_uses or v_mine >= c.max_per_buyer then 'coupon_used_up'
        when c.first_order_only and exists (select 1 from engine.trade_order o where o.installation_id = p_installation and o.buyer_account = p_account and o.status <> 'cancelled') then 'coupon_first_order' end;
      if v_coupon_problem is null then
        v_off := least(v_eligible, coalesce(c.max_off_minor, v_eligible), case c.kind when 'percent' then round(v_eligible * c.value / 10000.0)::bigint else c.value end);
      end if;
    end if;
  end if;
  -- The discount is shared over the eligible lines by value; running totals keep the parts adding up exactly.
  select coalesce(jsonb_agg(l || jsonb_build_object('discountMinor', off, 'netMinor', (l ->> 'grossMinor')::bigint - off) order by n), '[]') into v_lines from (
    select l, n, case when ok and v_off > 0 then round(v_off::numeric * running / v_eligible)::bigint - round(v_off::numeric * (running - gross) / v_eligible)::bigint else 0 end off from (
      select l, n, ok, gross, sum(case when ok then gross else 0 end) over (order by n) running from (
        select l, n, (l ->> 'grossMinor')::bigint gross, l ->> 'problem' is null and c.coupon_id is not null and (c.membership_id is null or (l ->> 'membershipId')::uuid = c.membership_id)
          and engine.covers(c.category, array(select jsonb_array_elements_text(l -> 'category'))) ok
        from jsonb_array_elements(v_lines) with ordinality e(l, n)) a) b) z;
  select coalesce(jsonb_agg(jsonb_build_object('membershipId', s.member, 'seller', s.seller, 'goodsMinor', s.goods, 'choices', coalesce(ch.choices, '[]'), 'method', coalesce(pick.method, 'arrange'),
      'feeMinor', coalesce(case when pick.free_from_minor <= s.goods then 0 else pick.fee_minor + case pick.method when 'delivery' then engine.weight_fee(s.member, s.grams) else 0 end end, 0), 'etaDays', pick.eta_days, 'note', coalesce(pick.note, ''),
      'problem', case when p_territory is not null and s.ships and s.has_rules and pick.method is null then 'no_delivery' end) order by s.seller, s.member), '[]') into v_shares
  from (select (l ->> 'membershipId')::uuid member, min(l ->> 'seller') seller, sum((l ->> 'netMinor')::bigint)::bigint goods, bool_or(l ->> 'kind' = 'product') ships, sum((l ->> 'quantity')::bigint * coalesce((select w.grams from engine.listing_weight w where w.listing_id = (l ->> 'listingId')::uuid), 0))::bigint grams,
      bool_or(exists (select 1 from engine.delivery_rule r where r.membership_id = (l ->> 'membershipId')::uuid)) has_rules
    from jsonb_array_elements(v_lines) l where l ->> 'problem' is null group by 1) s
  left join lateral (select jsonb_agg(jsonb_build_object('method', q.method, 'feeMinor', case when q.free_from_minor <= s.goods then 0 else q.fee_minor + case q.method when 'delivery' then engine.weight_fee(s.member, s.grams) else 0 end end, 'etaDays', q.eta_days, 'note', q.note) order by q.method) choices
    from (select distinct on (r.method) r.* from engine.delivery_rule r where s.ships and r.membership_id = s.member and p_territory is not null and engine.covers(r.territory, p_territory)
      order by r.method, cardinality(r.territory) desc, r.fee_minor) q) ch on true
  left join lateral (select r.* from engine.delivery_rule r where s.ships and r.membership_id = s.member and p_territory is not null and engine.covers(r.territory, p_territory)
    order by r.method = coalesce(p_methods ->> s.member::text, 'delivery') desc, cardinality(r.territory) desc, r.fee_minor limit 1) pick on true;
  select coalesce(sum((l ->> 'grossMinor')::bigint), 0) into v_goods from jsonb_array_elements(v_lines) l where l ->> 'problem' is null;
  select coalesce(sum((s ->> 'feeMinor')::bigint), 0) into v_delivery from jsonb_array_elements(v_shares) s;
  return jsonb_build_object('lines', v_lines, 'shares', v_shares, 'currency', v_currency, 'goodsMinor', v_goods, 'discountMinor', v_off, 'deliveryMinor', v_delivery, 'totalMinor', v_goods - v_off + v_delivery,
    'couponId', case when v_off > 0 then c.coupon_id end, 'couponFundedByMarketplace', c.coupon_id is not null and c.membership_id is null, 'couponProblem', v_coupon_problem,
    'ready', p_territory is not null and jsonb_array_length(v_lines) > 0 and v_coupon_problem is null and not exists (select 1 from jsonb_array_elements(v_lines) l where l ->> 'problem' is not null)
      and not exists (select 1 from jsonb_array_elements(v_shares) s where s ->> 'problem' is not null));
end $$;
create or replace function public.voiceup_engine_market_checkout(p_installation_id uuid, p_input jsonb, p_seen_total_minor bigint, p_idempotency_key text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); k engine.checkout; v_place text[]; v_contact jsonb; v_cart jsonb; e jsonb; s jsonb; o engine.trade_order; n integer := 0; v_orders jsonb := '[]'; v_first boolean; v_member text := '';
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform engine.require_trading(p_installation_id, 'listings');
  perform pg_advisory_xact_lock(hashtextextended('engine.cart:' || v_me::text || p_installation_id::text, 0));
  select * into k from engine.checkout where installation_id = p_installation_id and buyer_account = v_me and creation_key = p_idempotency_key;
  if found then
    return jsonb_build_object('checkoutId', k.checkout_id, 'totalMinor', k.total_minor, 'currency', k.currency, 'replayed', true, 'orders', (select jsonb_agg(order_id order by order_id) from engine.order_detail where checkout_id = k.checkout_id));
  end if;
  perform engine.only_keys(p_input, array['territory', 'coupon', 'methods', 'contact']);
  v_place := engine.text_path(p_input -> 'territory');
  if not engine.territory_valid(v_place) or cardinality(v_place) = 0 then perform engine.fail('422', 'territory_not_recognised'); end if;
  -- One order of locks everywhere: coupon, then listings by id. Concurrent buyers wait; the last piece is sold once.
  perform 1 from engine.coupon where installation_id = p_installation_id and code = upper(btrim(coalesce(p_input ->> 'coupon', ''))) and status = 'active' for update;
  perform 1 from engine.listing where listing_id in (select listing_id from engine.cart_item where account_id = v_me and installation_id = p_installation_id) order by listing_id for update;
  v_cart := engine.price_cart(p_installation_id, v_me, v_place, p_input ->> 'coupon', coalesce(p_input -> 'methods', '{}'));
  if jsonb_array_length(v_cart -> 'lines') = 0 then perform engine.fail('422', 'cart_empty'); end if;
  if v_cart ->> 'couponProblem' is not null then perform engine.fail('422', v_cart ->> 'couponProblem'); end if;
  if not (v_cart ->> 'ready')::boolean then perform engine.fail('409', 'cart_needs_attention'); end if;
  if (v_cart ->> 'totalMinor')::bigint is distinct from p_seen_total_minor then perform engine.fail('409', 'price_changed', v_cart ->> 'totalMinor'); end if;
  v_contact := engine.check_contact(p_input -> 'contact', exists (select 1 from jsonb_array_elements(v_cart -> 'shares') x where x ->> 'method' in ('delivery', 'arrange')));
  insert into engine.checkout (installation_id, buyer_account, territory, contact, currency, coupon_id, goods_minor, discount_minor, delivery_minor, total_minor, creation_key)
  values (p_installation_id, v_me, v_place, v_contact, v_cart ->> 'currency', (v_cart ->> 'couponId')::uuid, (v_cart ->> 'goodsMinor')::bigint, (v_cart ->> 'discountMinor')::bigint, (v_cart ->> 'deliveryMinor')::bigint,
    (v_cart ->> 'totalMinor')::bigint, p_idempotency_key) returning * into k;
  for e in select x from jsonb_array_elements(v_cart -> 'lines') x loop
    n := n + 1;
    v_first := v_member is distinct from e ->> 'membershipId'; v_member := e ->> 'membershipId';
    select x into s from jsonb_array_elements(v_cart -> 'shares') x where x ->> 'membershipId' = v_member;
    if e ->> 'variantId' is not null then update engine.listing_variant set stock = stock - (e ->> 'quantity')::integer where variant_id = (e ->> 'variantId')::uuid; end if;
    update engine.listing set stock = stock - (e ->> 'quantity')::integer where listing_id = (e ->> 'listingId')::uuid and stock is not null;
    o := engine.create_order(p_installation_id, v_me, v_member::uuid, (e ->> 'listingId')::uuid, null, e ->> 'title', (e ->> 'quantity')::integer, (e ->> 'netMinor')::bigint, k.currency, v_place, null, p_idempotency_key || ':' || n);
    insert into engine.order_detail (order_id, checkout_id, variant_id, variant_label, unit_minor, discount_minor, funded_by_marketplace, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact)
    values (o.order_id, k.checkout_id, (e ->> 'variantId')::uuid, e ->> 'option', (e ->> 'unitMinor')::bigint, (e ->> 'discountMinor')::bigint, (v_cart ->> 'couponFundedByMarketplace')::boolean, (e ->> 'taxBps')::integer,
      (e ->> 'returnDays')::integer, s ->> 'method', case when v_first then (s ->> 'feeMinor')::bigint else 0 end, (s ->> 'etaDays')::integer, coalesce(s ->> 'note', ''), v_contact);
    v_orders := v_orders || to_jsonb(o.order_id);
  end loop;
  delete from engine.cart_item where account_id = v_me and installation_id = p_installation_id; delete from engine.stock_hold where account_id = v_me and listing_id in (select o2.listing_id from engine.trade_order o2 join engine.order_detail d2 using (order_id) where d2.checkout_id = k.checkout_id);
  return jsonb_build_object('checkoutId', k.checkout_id, 'totalMinor', k.total_minor, 'currency', k.currency, 'replayed', false, 'orders', v_orders);
end $$;
create or replace function public.voiceup_engine_market_place_order(p_listing_id uuid, p_quantity integer, p_seen_price_minor bigint, p_territory jsonb, p_scheduled_for timestamptz, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); l engine.listing; o engine.trade_order; v_territory text[]; t engine.listing_terms; v_unit bigint; v_tax integer;
begin
  if v_buyer is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_quantity is null or p_quantity not between 1 and 100000 then perform engine.fail('400', 'invalid_quantity'); end if;
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found then perform engine.fail('404', 'listing_not_found'); end if;
  select * into o from engine.trade_order where installation_id = l.installation_id and buyer_account = v_buyer and creation_key = p_idempotency_key;
  if found then
    if o.listing_id is distinct from p_listing_id or o.quantity <> p_quantity then perform engine.fail('409', 'idempotency_key_reused'); end if;
    return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', true);
  end if;
  if l.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(l.installation_id, 'listings');
  if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) then perform engine.fail('422', 'option_required'); end if;
  if exists (select 1 from engine.service_schedule where listing_id = p_listing_id) then perform engine.fail('422', 'booking_required'); end if;
  select * into t from engine.listing_terms where listing_id = p_listing_id;
  if p_quantity < coalesce(t.min_quantity, 1) then perform engine.fail('422', 'min_quantity', t.min_quantity::text); end if;
  v_territory := engine.text_path(p_territory);
  if not engine.covers(l.territory, v_territory) then perform engine.fail('422', 'not_delivered_here'); end if;
  perform engine.require_right(l.installation_id, l.membership_id, v_territory, l.category);
  select unit, tax_bps into v_unit, v_tax from engine.live_price(p_listing_id, null, p_quantity, v_territory, v_buyer);
  if exists (select 1 from engine.rental_terms where listing_id = p_listing_id) then perform engine.fail('422', 'rental_required'); end if;
  if p_seen_price_minor is null or v_unit > p_seen_price_minor or (p_seen_price_minor <> v_unit and p_seen_price_minor <> l.price_minor) then perform engine.fail('409', 'price_changed', v_unit::text); end if;
  if p_scheduled_for is not null and (l.kind <> 'service' or p_scheduled_for < now()) then perform engine.fail('400', 'invalid_schedule'); end if;
  if l.stock is not null then
    if l.stock - engine.held(p_listing_id, null, v_buyer) < p_quantity then perform engine.fail('409', 'insufficient_stock', greatest(0, l.stock - engine.held(p_listing_id, null, v_buyer))::text); end if;
    update engine.listing set stock = stock - p_quantity where listing_id = p_listing_id;
  end if;
  o := engine.create_order(l.installation_id, v_buyer, l.membership_id, l.listing_id, null, l.title, p_quantity, v_unit * p_quantity, l.currency, v_territory, p_scheduled_for, p_idempotency_key);
  insert into engine.order_detail (order_id, unit_minor, tax_bps, return_days) values (o.order_id, v_unit, v_tax, coalesce(t.return_days, 0));
  return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', false);
end $$;
create or replace function engine.repeat_once(r engine.repeat_order) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare l engine.listing; v engine.listing_variant; t engine.listing_terms; d engine.delivery_rule; o engine.trade_order; v_unit bigint; v_goods bigint; v_fee bigint := 0; v_note text := ''; v_tax integer;
begin
  select * into l from engine.listing where listing_id = r.listing_id for update;
  select * into v from engine.listing_variant where variant_id = r.variant_id; select * into t from engine.listing_terms where listing_id = r.listing_id;
  if l.status <> 'published' or (r.variant_id is not null and not v.active) or not engine.marketplace_live(r.installation_id) or not engine.participant_covers(r.installation_id, l.membership_id, r.territory, l.category) or not exists (select 1 from engine.membership where membership_id = l.membership_id and status = 'active') then return 'not_offered'; end if;
  if (case when r.variant_id is null then l.stock else v.stock end) - engine.held(r.listing_id, r.variant_id, r.account_id) < r.quantity or r.quantity < coalesce(t.min_quantity, 1) then return 'out_of_stock'; end if;
  select unit, tax_bps into v_unit, v_tax from engine.live_price(r.listing_id, r.variant_id, r.quantity, r.territory, r.account_id); v_goods := v_unit * r.quantity;
  if exists (select 1 from engine.delivery_rule where membership_id = l.membership_id) then
    select * into d from engine.delivery_rule where membership_id = l.membership_id and engine.covers(territory, r.territory) order by method = 'delivery' desc, cardinality(territory) desc, fee_minor limit 1;
    if not found then return 'no_delivery'; end if; v_fee := case when d.free_from_minor <= v_goods then 0 else d.fee_minor + case d.method when 'delivery' then engine.weight_fee(l.membership_id, r.quantity * coalesce((select grams from engine.listing_weight where listing_id = l.listing_id), 0)::bigint) else 0 end end;
  end if;
  if v_goods + v_fee > r.most_minor then return 'dearer'; end if;
  begin perform engine.require_policies(r.account_id, r.installation_id, 'order'); exception when others then return 'policy'; end;
  if r.variant_id is not null then update engine.listing_variant set stock = stock - r.quantity where variant_id = r.variant_id; end if;
  update engine.listing set stock = stock - r.quantity where listing_id = r.listing_id;
  o := engine.create_order(r.installation_id, r.account_id, l.membership_id, l.listing_id, null, l.title, r.quantity, v_goods, l.currency, r.territory, null, 'repeat:' || r.repeat_id || ':' || r.placed + 1);
  insert into engine.order_detail (order_id, variant_id, variant_label, unit_minor, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact) values (o.order_id, r.variant_id, v.label, v_unit, v_tax, coalesce(t.return_days, 0), coalesce(d.method, 'arrange'), v_fee, d.eta_days, coalesce(d.note, ''), r.contact);
  update engine.repeat_order set last_order = o.order_id, placed = placed + 1 where repeat_id = r.repeat_id;
  return null;
end $$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_prices', 'voiceup_engine_market_pricing', 'voiceup_engine_market_save_place_prices', 'voiceup_engine_market_save_sale', 'voiceup_engine_market_place_rules', 'voiceup_engine_market_save_place_rule', 'voiceup_engine_market_groups', 'voiceup_engine_market_save_group', 'voiceup_engine_market_join_group', 'voiceup_engine_market_group_step', 'voiceup_engine_market_hold', 'voiceup_engine_market_rates', 'voiceup_engine_market_save_rates', 'voiceup_engine_market_staff', 'voiceup_engine_market_save_role', 'voiceup_engine_market_add_staff', 'voiceup_engine_market_end_staff', 'voiceup_engine_market_my_duties', 'voiceup_engine_market_answer_staff']::text[])) or (n.nspname = 'engine' and p.proname = any(array['may', 'has_duty', 'require_duty', 'require_whole_duty', 'live_price', 'held', 'duty_of']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_prices', 'voiceup_engine_market_rates') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
