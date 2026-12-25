-- Reverses 20261224178000_engine_dropshipping (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.supply_offer) or exists (select 1 from engine.resale) or exists (select 1 from engine.drop_order) then raise exception 'Records of engine_dropshipping exist; rollback refused.'; end if; end $$;
drop trigger resale_kept on engine.listing;
drop trigger source_changed on engine.listing;
drop trigger drop_placed on engine.order_detail;
drop trigger drop_follow on engine.trade_order;
create or replace function engine.policy_gate() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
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
    || case when p_buyer and p.code is not null and p.status in ('packed', 'sent', 'out', 'failed') then jsonb_build_object('code', p.code) else '{}' end order by p.number), '[]') from engine.parcel p where p.order_id = p_order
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
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions'] when 'buyer' then array['points', 'choices', 'seen'] else '{}'::text[] end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_drop_setting', 'voiceup_engine_market_save_supply', 'voiceup_engine_market_supply', 'voiceup_engine_market_supplies', 'voiceup_engine_market_resell', 'voiceup_engine_market_resale_step', 'voiceup_engine_market_drop_orders', 'voiceup_engine_market_supplied']::text[])) or (n.nspname = 'engine' and p.proname = any(array['resale_kept', 'resale_follow', 'source_changed', 'drop_placed', 'drop_step', 'drop_follow']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
drop table engine.drop_order, engine.resale, engine.supply_offer, engine.drop_setting;
commit;
