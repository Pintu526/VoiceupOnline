-- Reverses 20261224150000_engine_checkout_bookings (Development only). Refuses while its business records exist, so they are never dropped silently.
begin;
do $$ begin
  if exists (select 1 from engine.checkout) or exists (select 1 from engine.order_detail) or exists (select 1 from engine.listing_variant) or exists (select 1 from engine.coupon) or exists (select 1 from engine.service_schedule) then raise exception 'Checkout or booking records exist; rollback refused.'; end if;
end $$;
drop trigger listing_from_variants on engine.listing;
drop trigger trade_order_cancelled on engine.trade_order;
create or replace function public.voiceup_engine_market_place_order(p_listing_id uuid, p_quantity integer, p_seen_price_minor bigint, p_territory jsonb, p_scheduled_for timestamptz, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); l engine.listing; o engine.trade_order; v_territory text[];
begin
  if v_buyer is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_quantity is null or p_quantity not between 1 and 100000 then perform engine.fail('400', 'invalid_quantity'); end if;
  -- The listing row lock orders concurrent buyers, so the last unit is sold once.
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
  v_territory := engine.text_path(p_territory);
  if not engine.covers(l.territory, v_territory) then perform engine.fail('422', 'not_delivered_here'); end if;
  perform engine.require_right(l.installation_id, l.membership_id, v_territory, l.category);
  if l.price_minor is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', l.price_minor::text); end if;
  if p_scheduled_for is not null and (l.kind <> 'service' or p_scheduled_for < now()) then perform engine.fail('400', 'invalid_schedule'); end if;
  if l.stock is not null then
    if l.stock < p_quantity then perform engine.fail('409', 'insufficient_stock', l.stock::text); end if;
    update engine.listing set stock = stock - p_quantity where listing_id = p_listing_id;
  end if;
  o := engine.create_order(l.installation_id, v_buyer, l.membership_id, l.listing_id, null, l.title, p_quantity, l.price_minor * p_quantity, l.currency, v_territory, p_scheduled_for, p_idempotency_key);
  return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', false);
end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_offer', 'voiceup_engine_market_save_delivery', 'voiceup_engine_market_my_delivery', 'voiceup_engine_market_create_coupon', 'voiceup_engine_market_coupons', 'voiceup_engine_market_end_coupon', 'voiceup_engine_market_set_cart', 'voiceup_engine_market_cart', 'voiceup_engine_market_checkout', 'voiceup_engine_market_save_item', 'voiceup_engine_market_saved', 'voiceup_engine_market_save_schedule', 'voiceup_engine_market_time_off', 'voiceup_engine_market_slots', 'voiceup_engine_market_book', 'voiceup_engine_market_reschedule', 'voiceup_engine_market_calendar']))
        or (n.nspname = 'engine' and p.proname = any(array['listing_from_variants', 'unit_price', 'check_contact', 'price_cart', 'my_listing', 'coupon_member', 'service_slots', 'order_cancelled'])) loop
    execute format('drop function %s cascade', f.sig);
  end loop;
end $$;
drop table engine.booking, engine.service_closure, engine.service_schedule, engine.order_detail, engine.checkout, engine.saved_item, engine.cart_item, engine.coupon, engine.delivery_rule, engine.listing_variant, engine.listing_terms;
commit;
