-- Reverses 20261224177000_engine_growth (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.point_entry) or exists (select 1 from engine.invite_use) or exists (select 1 from engine.partner) or exists (select 1 from engine.bundle) or exists (select 1 from engine.promotion) then raise exception 'Records of engine_growth exist; rollback refused.'; end if; end $$;
alter table engine.ledger_entry drop constraint ledger_entry_kind_check;
alter table engine.ledger_entry add constraint ledger_entry_kind_check check (kind in ('commission', 'commission_returned', 'coupon_repaid', 'coupon_repaid_returned', 'settlement'));
alter table engine.ledger_entry drop constraint ledger_entry_check1;
alter table engine.ledger_entry add constraint ledger_entry_check1 check ((kind = 'settlement') = (order_id is null));
drop trigger growth_order on engine.trade_order;
drop trigger growth_refund on engine.order_refund;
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
create or replace function public.voiceup_engine_market_coupons(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_member uuid := engine.coupon_member(p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('couponId', c.coupon_id, 'code', c.code, 'kind', c.kind, 'value', c.value, 'currency', c.currency, 'minMinor', c.min_minor, 'endsAt', c.ends_at, 'maxUses', c.max_uses,
      'status', case when c.status = 'active' and c.ends_at <= now() then 'ended' else c.status end, 'fundedByMarketplace', c.membership_id is null, 'uses', (select count(*) from engine.checkout k where k.coupon_id = c.coupon_id),
      'givenMinor', (select coalesce(sum(k.discount_minor), 0) from engine.checkout k where k.coupon_id = c.coupon_id)) order by c.created_at desc)
    from engine.coupon c where c.installation_id = p_installation_id and ((v_admin and c.membership_id is null) or c.membership_id = v_member)), '[]');
end $$;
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
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales'] else '{}'::text[] end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_rewards', 'voiceup_engine_market_reward_desk', 'voiceup_engine_market_save_rewards', 'voiceup_engine_market_arrive', 'voiceup_engine_market_invite_step', 'voiceup_engine_market_redeem', 'voiceup_engine_market_claim_gift', 'voiceup_engine_market_claim_step', 'voiceup_engine_market_partner', 'voiceup_engine_market_my_bundles', 'voiceup_engine_market_save_bundle', 'voiceup_engine_market_bundles', 'voiceup_engine_market_promotions', 'voiceup_engine_market_promote', 'voiceup_engine_market_promotion_step', 'voiceup_engine_market_promoted', 'voiceup_engine_market_promo_open', 'voiceup_engine_market_choices', 'voiceup_engine_market_seen', 'voiceup_engine_market_for_you', 'voiceup_engine_market_winback', 'voiceup_engine_rewards_tick']::text[])) or (n.nspname = 'engine' and p.proname = any(array['new_code', 'points_of', 'points_ever', 'give_points', 'phone_of', 'growth_order', 'reward_invite', 'growth_refund', 'partner_money']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
alter table engine.coupon drop column only_account;
drop table engine.offer_sent, engine.seen_item, engine.person_choice_history, engine.person_choice, engine.promotion, engine.promotion_setting, engine.bundle_item, engine.bundle, engine.partner_payment, engine.partner_order, engine.partner_visit, engine.partner, engine.invite_use, engine.invite_link, engine.gift_claim, engine.gift, engine.reward_level, engine.point_entry, engine.reward_setting;
commit;
