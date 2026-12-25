-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): suppliers whose goods others may sell, resellers who sell them at their own price, and orders that go on to the supplier by themselves.
-- Extends 20261224177000. The buyer's contract is with the reseller; the supplier sends the goods. Stock is the supplier's, always. No least selling price can be asked, only a suggestion.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.drop_setting (installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, open boolean not null default true, name_supplier boolean not null default true, supplier_bps integer not null default 0 check (supplier_bps between 0 and 5000));
create table engine.supply_offer (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict, trade_minor bigint not null check (trade_minor between 1 and 1000000000000), ship_minor bigint not null default 0 check (ship_minor between 0 and 100000000), suggested_minor bigint check (suggested_minor > 0),
  note text not null default '' check (char_length(note) <= 1000), ask boolean not null default false, active boolean not null default true, updated_at timestamptz not null default now()
);
create table engine.resale (
  resale_id uuid primary key default gen_random_uuid(), source_listing_id uuid not null references engine.supply_offer(listing_id) on delete restrict, membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, listing_id uuid unique references engine.listing(listing_id) on delete restrict,
  status text not null check (status in ('asked', 'agreed', 'active', 'paused', 'ended')), why text not null default '' check (char_length(why) <= 60), at timestamptz not null default now(), unique (source_listing_id, membership_id), check (status <> 'active' or listing_id is not null)
);
create table engine.drop_order (order_id uuid primary key references engine.trade_order(order_id) on delete restrict, supply_order_id uuid not null unique references engine.trade_order(order_id) on delete restrict, check (order_id <> supply_order_id));
do $$ declare t text; r text; begin
  foreach t in array array['drop_setting', 'supply_offer', 'resale', 'drop_order'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
-- Goods of a reseller always carry the supplier's stock and never fall below the supplier's price.
create function engine.resale_kept() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare r engine.resale; s engine.listing; f engine.supply_offer;
begin
  select * into r from engine.resale where listing_id = new.listing_id and status in ('active', 'paused'); if not found then return new; end if;
  select * into s from engine.listing where listing_id = r.source_listing_id; select * into f from engine.supply_offer where listing_id = r.source_listing_id; new.stock := s.stock;
  if new.price_minor is distinct from old.price_minor and new.price_minor < f.trade_minor then perform engine.fail('422', 'below_trade_price', f.trade_minor::text); end if;
  if new.status in ('pending', 'published') and old.status is distinct from new.status and (s.status <> 'published' or not f.active) then perform engine.fail('422', 'supplier_not_selling'); end if;
  return new;
end $$;
create trigger resale_kept before update on engine.listing for each row execute function engine.resale_kept();
-- What the supplier changes reaches everyone who sells the same goods.
create function engine.resale_follow(p_source uuid) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare s engine.listing; f engine.supply_offer; r record; v_why text;
begin
  select * into s from engine.listing where listing_id = p_source; select * into f from engine.supply_offer where listing_id = p_source;
  for r in select x.*, l.price_minor, l.status listing_status, l.stock, l.title, l.installation_id from engine.resale x join engine.listing l using (listing_id) where x.source_listing_id = p_source and x.status in ('active', 'paused') order by l.listing_id for update of l loop
    v_why := case when s.status <> 'published' or not f.active then 'supplier_stopped' when r.price_minor < f.trade_minor then 'price_too_low' else '' end;
    if v_why <> '' and r.status = 'active' then
      update engine.resale set status = 'paused', why = v_why where resale_id = r.resale_id; update engine.listing set status = 'withdrawn', revision = revision + 1, updated_at = now() where listing_id = r.listing_id and status = 'published';
      insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(r.membership_id), r.installation_id, 'resale_paused', r.resale_id, r.title);
    elsif v_why = '' and r.status = 'paused' then
      update engine.resale set status = 'active', why = '' where resale_id = r.resale_id; update engine.listing set status = 'published', stock = s.stock, revision = revision + 1, updated_at = now() where listing_id = r.listing_id and status = 'withdrawn';
      insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(r.membership_id), r.installation_id, 'resale_again', r.resale_id, r.title);
    elsif r.stock is distinct from s.stock then update engine.listing set stock = s.stock where listing_id = r.listing_id; end if;
  end loop;
end $$;
create function engine.source_changed() returns trigger language plpgsql set search_path = pg_catalog, engine as $$ begin if exists (select 1 from engine.supply_offer where listing_id = new.listing_id) then perform engine.resale_follow(new.listing_id); end if; return null; end $$;
create trigger source_changed after update of stock, status on engine.listing for each row when (old.stock is distinct from new.stock or old.status is distinct from new.status) execute function engine.source_changed();

-- An order for a reseller's goods becomes the reseller's order with the supplier, in the same moment or not at all.
create function engine.drop_placed() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.trade_order; r engine.resale; s engine.listing; f engine.supply_offer; x engine.trade_order; v_bps integer;
begin
  select * into o from engine.trade_order where order_id = new.order_id; select * into r from engine.resale where listing_id = o.listing_id and status in ('active', 'paused'); if not found then return null; end if;
  if r.status <> 'active' then perform engine.fail('409', 'cart_needs_attention'); end if;
  select * into s from engine.listing where listing_id = r.source_listing_id for update; select * into f from engine.supply_offer where listing_id = r.source_listing_id;
  if s.status <> 'published' or not f.active or s.stock < o.quantity then perform engine.fail('409', 'insufficient_stock', s.stock::text); end if;
  x := engine.create_order(o.installation_id, engine.member_account(r.membership_id), s.membership_id, s.listing_id, null, s.title, o.quantity, f.trade_minor * o.quantity, s.currency, o.territory, null, 'drop:' || o.order_id);
  select supplier_bps into v_bps from engine.drop_setting where installation_id = o.installation_id;
  -- The marketplace takes its share from the buyer's order; from the supplier's only what it has set for that.
  update engine.trade_order set marketplace_commission_minor = round(amount_minor * coalesce(v_bps, 0) / 10000.0), saas_commission_minor = 0 where order_id = x.order_id;
  insert into engine.order_detail (order_id, unit_minor, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact) values (x.order_id, f.trade_minor, coalesce((select tax_bps from engine.listing_terms where listing_id = s.listing_id), 0), new.return_days, new.method, f.ship_minor, new.eta_days, new.delivery_note, new.contact);
  insert into engine.drop_order values (o.order_id, x.order_id); update engine.listing set stock = stock - o.quantity where listing_id = s.listing_id; return null;
end $$;
create trigger drop_placed after insert on engine.order_detail for each row execute function engine.drop_placed();
create function engine.drop_step(p_order uuid, p_from text, p_to text) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.trade_order;
begin
  update engine.trade_order set status = p_to, revision = revision + 1, updated_at = now() where order_id = p_order and status = p_from returning * into o; if not found then return; end if;
  if p_to = 'cancelled' then update engine.listing set stock = stock + o.quantity where listing_id = o.listing_id and stock is not null; end if; perform engine.log_trade(o.installation_id, 'order', p_order, p_to, jsonb_build_object('from', p_from, 'by', 'supply'));
end $$;
create function engine.drop_follow() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare d engine.drop_order; o engine.trade_order;
begin
  select * into d from engine.drop_order where supply_order_id = new.order_id;
  if found then
    select * into o from engine.trade_order where order_id = d.order_id;
    if new.status in ('accepted', 'fulfilled') then perform engine.drop_step(d.order_id, 'placed', 'accepted'); end if;
    if new.status = 'fulfilled' then perform engine.drop_step(d.order_id, 'accepted', 'fulfilled'); end if;
    -- A supplier who cannot send leaves the reseller to decide: another source, or cancel with the buyer.
    if new.status = 'cancelled' and o.status in ('placed', 'accepted') then insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(o.membership_id), o.installation_id, 'supply_failed', o.order_id, o.title); end if; return null;
  end if;
  select * into d from engine.drop_order where order_id = new.order_id;
  if found and new.status = 'cancelled' then
    if (select status from engine.trade_order where order_id = d.supply_order_id) = 'fulfilled' then perform engine.fail('422', 'parcels_on_the_way'); end if;
    perform engine.drop_step(d.supply_order_id, 'placed', 'cancelled'); perform engine.drop_step(d.supply_order_id, 'accepted', 'cancelled');
  elsif found and new.status = 'completed' then perform engine.drop_step(d.supply_order_id, 'fulfilled', 'completed'); end if;
  return null;
end $$;
create trigger drop_follow after update of status on engine.trade_order for each row when (old.status is distinct from new.status) execute function engine.drop_follow();
create or replace function engine.policy_gate() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  -- An order that a reseller's sale passes on was agreed when the reseller took the goods.
  if tg_table_name = 'trade_order' and to_jsonb(new) ->> 'creation_key' like 'drop:%' then return new; end if;
  if tg_table_name = 'trade_order' then perform engine.require_policies((to_jsonb(new) ->> 'buyer_account')::uuid, new.installation_id, 'order');
  elsif tg_table_name = 'listing' then perform engine.require_policies(engine.member_account((to_jsonb(new) ->> 'membership_id')::uuid), new.installation_id, 'sell');
  else perform engine.require_policies((to_jsonb(new) ->> 'account_id')::uuid, new.installation_id, 'sell'); end if;
  return new;
end $$;
create or replace function engine.growth_order() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare r engine.reward_setting; v_left bigint; v_points integer; i engine.invite_use; v_why text; v engine.partner_visit;
begin
  if tg_op = 'INSERT' then
    select x.* into v from engine.partner_visit x join engine.partner p using (partner_id) where x.installation_id = new.installation_id and x.account_id = new.buyer_account and x.until > now() and p.status = 'active' and p.account_id <> new.buyer_account and p.bps > 0;
    if found then insert into engine.partner_order (order_id, partner_id, bps, currency) select new.order_id, v.partner_id, p.bps, new.currency from engine.partner p where p.partner_id = v.partner_id; end if;
    return null;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then update engine.partner_order set status = 'lost', earned_minor = 0 where order_id = new.order_id; return null; end if;
  if new.status <> 'completed' or old.status = 'completed' then return null; end if;
  v_left := new.amount_minor - engine.refunded(new.order_id);
  update engine.partner_order set status = 'earned', earned_minor = round(v_left * bps / 10000.0) where order_id = new.order_id;
  select * into r from engine.reward_setting where installation_id = new.installation_id and active; if not found or r.currency <> new.currency then return null; end if;
  v_points := (v_left / r.minor_per_point)::integer; perform engine.give_points(new.installation_id, new.buyer_account, v_points, 'order', new.order_id::text, new.title);
  -- An invitation counts with the first finished order that is large enough.
  select * into i from engine.invite_use where installation_id = new.installation_id and account_id = new.buyer_account and status = 'arrived' for update;
  if i.account_id is not null and v_left >= r.invite_least_minor then
    v_why := case when exists (select 1 from engine.phone_of(i.account_id, i.installation_id) a join engine.phone_of(i.inviter, i.installation_id) b on a = b) then 'same_phone'
      when (select count(*) from engine.invite_use where installation_id = i.installation_id and inviter = i.inviter and status = 'rewarded' and at > now() - interval '30 days') >= r.invite_month_cap then 'many_in_a_month' end;
    update engine.invite_use set status = case when v_why is null then 'rewarded' else 'held' end, why = v_why, order_id = new.order_id where installation_id = i.installation_id and account_id = i.account_id;
    if v_why is null then perform engine.reward_invite(i.installation_id, i.account_id, i.inviter); else perform engine.tell_operators(i.installation_id, 'invite_held', new.order_id, new.title); end if;
  end if;
  return null;
end $$;
create or replace function engine.parcel_json(p_order uuid, p_buyer boolean) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('parcelId', p.parcel_id, 'number', p.number, 'units', p.units, 'grams', p.grams, 'carrier', p.carrier, 'tracking', p.tracking, 'link', p.link, 'promisedOn', p.promised_on, 'status', p.status, 'visits', p.visits, 'revision', p.revision, 'needsCode', p.code is not null, 'locked', p.wrong_codes >= 5, 'late', p.promised_on < current_date and p.status in ('packed', 'sent', 'out', 'failed'),
      'events', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'place', e.place, 'note', e.note, 'at', e.at, 'carrier', e.by_carrier) order by e.event_id) from engine.parcel_event e where e.parcel_id = p.parcel_id), '[]'))
    -- Only the buyer is shown the code; the seller has to be told it at the door.
    || case when p_buyer and not exists (select 1 from engine.drop_order k where k.supply_order_id = p_order) and p.code is not null and p.status in ('packed', 'sent', 'out', 'failed') then jsonb_build_object('code', p.code) else '{}' end order by p.number), '[]') from engine.parcel p where p.order_id = coalesce((select k.supply_order_id from engine.drop_order k where k.order_id = p_order), p_order)
$$;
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
  perform 1 from engine.listing where listing_id in (select listing_id from engine.cart_item where account_id = v_me and installation_id = p_installation_id union select r.source_listing_id from engine.resale r join engine.cart_item c on c.listing_id = r.listing_id where c.account_id = v_me and c.installation_id = p_installation_id) order by listing_id for update;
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

create function public.voiceup_engine_market_drop_setting(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.drop_setting;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_input is not null then
    perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['open', 'nameSupplier', 'supplierBps']);
    begin insert into engine.drop_setting values (p_installation_id, (p_input ->> 'open')::boolean, (p_input ->> 'nameSupplier')::boolean, (p_input ->> 'supplierBps')::integer) on conflict (installation_id) do update set open = excluded.open, name_supplier = excluded.name_supplier, supplier_bps = excluded.supplier_bps; exception when check_violation or not_null_violation or invalid_text_representation then perform engine.fail('400', 'invalid_setting'); end;
  end if;
  select * into s from engine.drop_setting where installation_id = p_installation_id; return jsonb_build_object('open', coalesce(s.open, true), 'nameSupplier', coalesce(s.name_supplier, true), 'supplierBps', coalesce(s.supplier_bps, 0));
end $$;
create function public.voiceup_engine_market_save_supply(p_listing_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null);
begin
  if exists (select 1 from engine.drop_setting where installation_id = l.installation_id and not open) then perform engine.fail('422', 'supplying_closed'); end if;
  if l.kind <> 'product' or exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) or exists (select 1 from engine.rental_terms where listing_id = p_listing_id) or exists (select 1 from engine.digital_item where listing_id = p_listing_id) or exists (select 1 from engine.resale where listing_id = p_listing_id) then perform engine.fail('422', 'supply_not_possible'); end if;
  perform engine.only_keys(p_input, array['tradeMinor', 'shipMinor', 'suggestedMinor', 'note', 'ask', 'active']);
  begin insert into engine.supply_offer (listing_id, trade_minor, ship_minor, suggested_minor, note, ask, active) values (p_listing_id, (p_input ->> 'tradeMinor')::bigint, coalesce((p_input ->> 'shipMinor')::bigint, 0), (p_input ->> 'suggestedMinor')::bigint, btrim(coalesce(p_input ->> 'note', '')), coalesce((p_input ->> 'ask')::boolean, false), coalesce((p_input ->> 'active')::boolean, true))
    on conflict (listing_id) do update set trade_minor = excluded.trade_minor, ship_minor = excluded.ship_minor, suggested_minor = excluded.suggested_minor, note = excluded.note, ask = excluded.ask, active = excluded.active, updated_at = now();
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_supply'); end;
  perform engine.resale_follow(p_listing_id); perform engine.log_trade(l.installation_id, 'listing', p_listing_id, 'supply', p_input); return jsonb_build_object('saved', true);
end $$;
create function public.voiceup_engine_market_supply(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing;
begin
  select * into l from engine.listing where listing_id = p_listing_id; if not found or not engine.owns_membership(l.membership_id) then perform engine.fail('404', 'listing_not_found'); end if;
  return jsonb_build_object('offer', (select engine.camel(to_jsonb(f) - 'listing_id' - 'updated_at') from engine.supply_offer f where f.listing_id = p_listing_id), 'from', (select jsonb_build_object('seller', p.display_name, 'tradeMinor', f.trade_minor, 'shipMinor', f.ship_minor) from engine.resale r join engine.supply_offer f on f.listing_id = r.source_listing_id join engine.listing s on s.listing_id = f.listing_id join engine.participant_profile p on p.membership_id = s.membership_id where r.listing_id = p_listing_id),
    'resellers', coalesce((select jsonb_agg(jsonb_build_object('resaleId', r.resale_id, 'name', p.display_name, 'status', r.status, 'sold', (select count(*) from engine.drop_order d join engine.trade_order o on o.order_id = d.order_id where o.listing_id = r.listing_id and o.status <> 'cancelled')) order by r.status = 'asked' desc, p.display_name) from engine.resale r join engine.participant_profile p using (membership_id) where r.source_listing_id = p_listing_id), '[]'));
end $$;
-- What a seller here may take into their own shop, and what they have taken.
create function public.voiceup_engine_market_supplies(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.my_selling_membership(p_installation_id, 'product');
begin
  if v_me is null then perform engine.fail('403', 'selling_role_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'seller', p.display_name, 'verified', p.verified_at is not null, 'priceMinor', l.price_minor, 'currency', l.currency, 'stock', l.stock, 'tradeMinor', f.trade_minor, 'shipMinor', f.ship_minor, 'suggestedMinor', f.suggested_minor, 'note', f.note, 'ask', f.ask,
      'mine', (select jsonb_build_object('resaleId', r.resale_id, 'status', r.status, 'why', r.why, 'listingId', r.listing_id, 'priceMinor', x.price_minor, 'listingStatus', x.status) from engine.resale r left join engine.listing x on x.listing_id = r.listing_id where r.source_listing_id = l.listing_id and r.membership_id = v_me)) order by l.title, l.listing_id)
    from engine.supply_offer f join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where l.installation_id = p_installation_id and l.membership_id <> v_me and ((f.active and l.status = 'published') or exists (select 1 from engine.resale r where r.source_listing_id = l.listing_id and r.membership_id = v_me and r.status <> 'ended'))), '[]');
end $$;
create function public.voiceup_engine_market_resell(p_listing_id uuid, p_price_minor bigint) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.listing; f engine.supply_offer; r engine.resale; v_me uuid; v_new jsonb; v_id uuid;
begin
  select * into s from engine.listing where listing_id = p_listing_id for update; select * into f from engine.supply_offer where listing_id = p_listing_id and active; if s.listing_id is null or f.listing_id is null or s.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(s.installation_id, 'listings'); if exists (select 1 from engine.drop_setting where installation_id = s.installation_id and not open) then perform engine.fail('422', 'supplying_closed'); end if;
  v_me := engine.my_selling_membership(s.installation_id, 'product'); if v_me is null then perform engine.fail('403', 'selling_role_required'); end if; if v_me = s.membership_id then perform engine.fail('422', 'own_listing'); end if;
  perform engine.require_policies(engine.actor_account(auth.uid()), s.installation_id, 'order'); select * into r from engine.resale where source_listing_id = p_listing_id and membership_id = v_me for update;
  if r.resale_id is null then insert into engine.resale (source_listing_id, membership_id, status) values (p_listing_id, v_me, case when f.ask then 'asked' else 'agreed' end) returning * into r; if f.ask then perform engine.tell(engine.member_account(s.membership_id), s.installation_id, 'resale_asked', p_listing_id, s.title); end if;
  elsif r.status = 'ended' then if f.ask then perform engine.fail('403', 'supplier_said_no'); end if; update engine.resale set status = 'agreed', listing_id = null where resale_id = r.resale_id returning * into r; end if;
  if r.status = 'asked' then return jsonb_build_object('status', 'asked'); end if; if r.listing_id is not null then return jsonb_build_object('status', r.status, 'listingId', r.listing_id); end if;
  if p_price_minor is null or p_price_minor < f.trade_minor then perform engine.fail('422', 'below_trade_price', f.trade_minor::text); end if;
  v_new := public.voiceup_engine_market_save_listing(s.installation_id, null, jsonb_build_object('kind', 'product', 'title', s.title, 'description', s.description, 'category', to_jsonb(s.category), 'territory', to_jsonb(s.territory), 'priceMinor', p_price_minor, 'currency', s.currency, 'stock', s.stock), null); v_id := (v_new ->> 'listingId')::uuid;
  update engine.resale set status = 'active', listing_id = v_id, why = '' where resale_id = r.resale_id;
  insert into engine.listing_media (listing_id, kind, place, mime, size, sha256, content, small, alt, title, number, issuer, valid_until, status) select v_id, kind, place, mime, size, sha256, content, small, alt, title, number, issuer, valid_until, 'waiting' from engine.listing_media where listing_id = p_listing_id and status = 'shown';
  insert into engine.listing_words (listing_id, waiting) select v_id, live from engine.listing_words where listing_id = p_listing_id and live <> '{}'; insert into engine.listing_weight select v_id, w.grams from engine.listing_weight w where w.listing_id = p_listing_id;
  insert into engine.listing_terms (listing_id, tax_bps, return_days, attributes) select v_id, tax_bps, return_days, attributes from engine.listing_terms where listing_id = p_listing_id; insert into engine.field_answer select (jsonb_populate_record(a, jsonb_build_object('subject_id', v_id))).* from engine.field_answer a where a.subject_id = p_listing_id;
  return jsonb_build_object('status', 'active', 'listingId', v_id);
end $$;
create function public.voiceup_engine_market_resale_step(p_resale_id uuid, p_step text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.resale; s engine.listing; v_supplier boolean; v_reseller boolean;
begin
  select * into r from engine.resale where resale_id = p_resale_id for update; select * into s from engine.listing where listing_id = r.source_listing_id; v_supplier := engine.owns_membership(s.membership_id); v_reseller := engine.owns_membership(r.membership_id);
  if r.resale_id is null or not (v_supplier or v_reseller) then perform engine.fail('404', 'resale_not_found'); end if;
  if v_supplier and p_step = 'accept' and r.status in ('asked', 'ended') then update engine.resale set status = 'agreed', listing_id = case when status = 'ended' then null else listing_id end where resale_id = p_resale_id;
  elsif p_step = 'end' and r.status <> 'ended' then
    update engine.listing set status = 'withdrawn', revision = revision + 1, updated_at = now() where listing_id = r.listing_id and status in ('pending', 'published'); update engine.resale set status = 'ended', listing_id = null where resale_id = p_resale_id;
  else perform engine.fail('422', 'step_not_allowed'); end if;
  perform engine.tell(engine.member_account(case when v_supplier then r.membership_id else s.membership_id end), s.installation_id, 'resale_' || p_step, r.source_listing_id, s.title); return jsonb_build_object('done', true);
end $$;
create function public.voiceup_engine_market_drop_orders(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('orderId', o.order_id, 'supplyOrderId', x.order_id, 'title', o.title, 'quantity', o.quantity, 'status', o.status, 'supplyStatus', x.status, 'soldMinor', o.amount_minor, 'costMinor', x.amount_minor + coalesce(d.delivery_minor, 0), 'commissionMinor', o.marketplace_commission_minor, 'currency', o.currency, 'supplier', p.display_name, 'at', o.created_at) order by o.created_at desc), '[]')
  from engine.drop_order k join engine.trade_order o on o.order_id = k.order_id join engine.trade_order x on x.order_id = k.supply_order_id left join engine.order_detail d on d.order_id = x.order_id join engine.participant_profile p on p.membership_id = x.membership_id where o.installation_id = p_installation_id and engine.owns_membership(o.membership_id)
$$;
create function public.voiceup_engine_market_supplied(p_listing_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select jsonb_build_object('by', case when coalesce(g.name_supplier, true) then p.display_name end) from engine.resale r join engine.listing l on l.listing_id = r.listing_id and l.status = 'published' join engine.listing s on s.listing_id = r.source_listing_id join engine.participant_profile p on p.membership_id = s.membership_id left join engine.drop_setting g on g.installation_id = l.installation_id where r.listing_id = p_listing_id and r.status = 'active'
$$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders'] when 'buyer' then array['points', 'choices', 'seen'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_drop_setting', 'voiceup_engine_market_save_supply', 'voiceup_engine_market_supply', 'voiceup_engine_market_supplies', 'voiceup_engine_market_resell', 'voiceup_engine_market_resale_step', 'voiceup_engine_market_drop_orders', 'voiceup_engine_market_supplied']::text[])) or (n.nspname = 'engine' and p.proname = any(array['resale_kept', 'resale_follow', 'source_changed', 'drop_placed', 'drop_step', 'drop_follow']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_supplied') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
