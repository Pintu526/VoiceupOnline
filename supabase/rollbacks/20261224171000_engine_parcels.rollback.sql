-- Reverses 20261224171000_engine_parcels (Development only). Refuses while parcels, weights or addresses exist.
begin;
do $$ begin if exists (select 1 from engine.parcel) or exists (select 1 from engine.address) or exists (select 1 from engine.listing_weight) then raise exception 'Parcels, weights or addresses exist; rollback refused.'; end if; end $$;
drop trigger parcels_agree on engine.trade_order;
create or replace function engine.price_cart(p_installation uuid, p_account uuid, p_territory text[], p_code text, p_methods jsonb) returns jsonb language plpgsql stable
set search_path = pg_catalog, engine as $$
declare v_lines jsonb; c engine.coupon; v_eligible bigint := 0; v_off bigint := 0; v_coupon_problem text; v_shares jsonb; v_goods bigint; v_delivery bigint; v_currency text; v_uses integer; v_mine integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('listingId', x.listing_id, 'variantId', x.variant_id, 'title', x.title, 'option', x.label, 'kind', x.kind, 'membershipId', x.membership_id, 'seller', x.display_name,
      'category', to_jsonb(x.category), 'quantity', x.quantity, 'minQuantity', x.min_quantity, 'stock', x.left_in_stock, 'unitMinor', x.unit, 'grossMinor', x.unit * x.quantity, 'currency', x.currency, 'taxBps', x.tax_bps,
      'returnDays', x.return_days, 'problem', x.problem) order by x.display_name, x.membership_id, x.added_at, x.listing_id, x.variant_id), '[]') into v_lines
  from (
    select i.listing_id, i.variant_id, i.quantity, i.added_at, l.title, l.kind, l.membership_id, l.category, l.currency, p.display_name, v.label, coalesce(t.min_quantity, 1) min_quantity,
      coalesce(t.tax_bps, 0) tax_bps, coalesce(t.return_days, 0) return_days, case when i.variant_id is null then l.stock else v.stock end left_in_stock,
      engine.member_price(engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), i.quantity), p_installation, l.membership_id, p_account) unit,
      case when l.status <> 'published' or m.status <> 'active' or (i.variant_id is not null and not v.active) or (i.variant_id is null and exists (select 1 from engine.listing_variant o where o.listing_id = l.listing_id and o.active))
          or exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id) or exists (select 1 from engine.rental_terms h where h.listing_id = l.listing_id) or not engine.marketplace_feature(p_installation, 'listings') then 'unavailable'
        when p_territory is not null and not (engine.covers(l.territory, p_territory) and engine.participant_covers(p_installation, l.membership_id, p_territory, l.category)
          and engine.membership_scope_covers(l.membership_id, p_territory)) then 'not_delivered_here'
        when i.quantity < coalesce(t.min_quantity, 1) then 'min_quantity'
        when case when i.variant_id is null then l.stock else v.stock end < i.quantity then 'insufficient_stock' end problem
    from engine.cart_item i join engine.listing l using (listing_id) join engine.participant_profile p on p.membership_id = l.membership_id join engine.membership m on m.membership_id = l.membership_id
      left join engine.listing_variant v on v.variant_id = i.variant_id left join engine.listing_terms t on t.listing_id = l.listing_id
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
      'feeMinor', coalesce(case when pick.free_from_minor <= s.goods then 0 else pick.fee_minor end, 0), 'etaDays', pick.eta_days, 'note', coalesce(pick.note, ''),
      'problem', case when p_territory is not null and s.ships and s.has_rules and pick.method is null then 'no_delivery' end) order by s.seller, s.member), '[]') into v_shares
  from (select (l ->> 'membershipId')::uuid member, min(l ->> 'seller') seller, sum((l ->> 'netMinor')::bigint)::bigint goods, bool_or(l ->> 'kind' = 'product') ships,
      bool_or(exists (select 1 from engine.delivery_rule r where r.membership_id = (l ->> 'membershipId')::uuid)) has_rules
    from jsonb_array_elements(v_lines) l where l ->> 'problem' is null group by 1) s
  left join lateral (select jsonb_agg(jsonb_build_object('method', q.method, 'feeMinor', case when q.free_from_minor <= s.goods then 0 else q.fee_minor end, 'etaDays', q.eta_days, 'note', q.note) order by q.method) choices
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
create or replace function engine.repeat_once(r engine.repeat_order) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare l engine.listing; v engine.listing_variant; t engine.listing_terms; d engine.delivery_rule; o engine.trade_order; v_unit bigint; v_goods bigint; v_fee bigint := 0; v_note text := '';
begin
  select * into l from engine.listing where listing_id = r.listing_id for update;
  select * into v from engine.listing_variant where variant_id = r.variant_id; select * into t from engine.listing_terms where listing_id = r.listing_id;
  if l.status <> 'published' or (r.variant_id is not null and not v.active) or not engine.marketplace_live(r.installation_id) or not engine.participant_covers(r.installation_id, l.membership_id, r.territory, l.category) or not exists (select 1 from engine.membership where membership_id = l.membership_id and status = 'active') then return 'not_offered'; end if;
  if (case when r.variant_id is null then l.stock else v.stock end) < r.quantity or r.quantity < coalesce(t.min_quantity, 1) then return 'out_of_stock'; end if;
  v_unit := engine.member_price(engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), r.quantity), r.installation_id, l.membership_id, r.account_id); v_goods := v_unit * r.quantity;
  if exists (select 1 from engine.delivery_rule where membership_id = l.membership_id) then
    select * into d from engine.delivery_rule where membership_id = l.membership_id and engine.covers(territory, r.territory) order by method = 'delivery' desc, cardinality(territory) desc, fee_minor limit 1;
    if not found then return 'no_delivery'; end if; v_fee := case when d.free_from_minor <= v_goods then 0 else d.fee_minor end;
  end if;
  if v_goods + v_fee > r.most_minor then return 'dearer'; end if;
  begin perform engine.require_policies(r.account_id, r.installation_id, 'order'); exception when others then return 'policy'; end;
  if r.variant_id is not null then update engine.listing_variant set stock = stock - r.quantity where variant_id = r.variant_id; end if;
  update engine.listing set stock = stock - r.quantity where listing_id = r.listing_id;
  o := engine.create_order(r.installation_id, r.account_id, l.membership_id, l.listing_id, null, l.title, r.quantity, v_goods, l.currency, r.territory, null, 'repeat:' || r.repeat_id || ':' || r.placed + 1);
  insert into engine.order_detail (order_id, variant_id, variant_label, unit_minor, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact) values (o.order_id, r.variant_id, v.label, v_unit, coalesce(t.tax_bps, 0), coalesce(t.return_days, 0), coalesce(d.method, 'arrange'), v_fee, d.eta_days, coalesce(d.note, ''), r.contact);
  update engine.repeat_order set last_order = o.order_id, placed = placed + 1 where repeat_id = r.repeat_id;
  return null;
end $$;
create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms', 'rentals', 'memberPlans', 'collections', 'records', 'pages', 'pageImages']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers', 'digitalGoods', 'digitalKeys', 'rentals', 'memberPlans', 'planMembers']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches', 'rentals', 'memberships', 'repeatOrders', 'records']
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
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_shipping', 'voiceup_engine_market_save_shipping', 'voiceup_engine_market_parcels', 'voiceup_engine_market_pack', 'voiceup_engine_market_parcel_step', 'voiceup_engine_market_addresses', 'voiceup_engine_market_save_address', 'voiceup_engine_parcel_report'])) or (n.nspname = 'engine' and p.proname in ('weight_fee', 'parcel_json', 'parcel_moved', 'parcel_may', 'parcels_agree')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.parcel_event, engine.parcel, engine.address, engine.listing_weight, engine.shipping_setting;
commit;
