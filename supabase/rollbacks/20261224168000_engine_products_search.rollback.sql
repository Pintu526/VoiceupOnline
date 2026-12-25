-- Reverses 20261224168000_engine_products_search (Development only). Refuses while products, synonyms or saved searches exist.
begin;
do $$ begin if exists (select 1 from engine.product) or exists (select 1 from engine.manufacturer) or exists (select 1 from engine.search_synonym) or exists (select 1 from engine.saved_search) then raise exception 'Product or search records exist; rollback refused.'; end if; end $$;
drop trigger listing_words_learned on engine.listing;
create or replace function public.voiceup_engine_market_browse(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, engine as $$
declare v_inst uuid; v_category text[]; v_territory text[]; v_words text[]; v_rows jsonb; v_total bigint; v_offset integer; v_min bigint; v_max bigint; v_rating numeric;
begin
  select i.installation_id into v_inst from engine.installation i join engine.marketplace m using (installation_id) where i.slug = lower(p_slug) and i.status = 'active';
  if v_inst is null then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_live(v_inst) then perform engine.fail('503', 'installation_unavailable'); end if;
  perform engine.only_keys(p_filter, array['q', 'category', 'territory', 'kind', 'minPriceMinor', 'maxPriceMinor', 'sort', 'offset', 'minRating', 'available', 'verified', 'seller']);
  v_category := case when p_filter ? 'category' then engine.text_path(p_filter -> 'category') else '{}' end;
  v_territory := case when p_filter ? 'territory' then engine.text_path(p_filter -> 'territory') end;
  -- Every word must appear, in any order, so "sofa teak" finds "Teak sofa".
  v_words := array(select w from regexp_split_to_table(lower(btrim(left(coalesce(p_filter ->> 'q', ''), 100))), '\s+') w where w <> '' limit 8);
  begin v_offset := least(greatest(coalesce((p_filter ->> 'offset')::integer, 0), 0), 10000); v_min := (p_filter ->> 'minPriceMinor')::bigint; v_max := (p_filter ->> 'maxPriceMinor')::bigint; v_rating := (p_filter ->> 'minRating')::numeric;
  exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  with visible as (
    select l.*, p.display_name, p.verified_at, r.rating, coalesce(r.n, 0) reviews from engine.listing l join engine.participant_profile p using (membership_id) join engine.membership m using (membership_id)
      left join lateral (select round(avg(v.rating), 1) rating, count(*) n from engine.review v where v.listing_id = l.listing_id and v.status = 'published') r on true
    where l.installation_id = v_inst and l.status = 'published' and m.status = 'active' and engine.covers(v_category, l.category)
      and (v_territory is null or engine.covers(l.territory, v_territory)) and (p_filter ->> 'kind' is null or l.kind = p_filter ->> 'kind')
      and (v_min is null or l.price_minor >= v_min) and (v_max is null or l.price_minor <= v_max) and (v_rating is null or r.rating >= v_rating)
      and (p_filter ->> 'available' is distinct from 'true' or l.stock is null or l.stock > 0) and (p_filter ->> 'verified' is distinct from 'true' or p.verified_at is not null)
      and (p_filter ->> 'seller' is null or p.display_name = p_filter ->> 'seller')
      and not exists (select 1 from unnest(v_words) w where position(w in lower(l.title || ' ' || l.description || ' ' || p.display_name)) = 0)
      and engine.marketplace_feature(v_inst, 'listings') and engine.participant_covers(v_inst, l.membership_id, l.territory, l.category)),
  page as (select * from visible order by case when p_filter ->> 'sort' = 'price-asc' then price_minor end asc, case when p_filter ->> 'sort' = 'price-desc' then price_minor end desc, case when p_filter ->> 'sort' = 'rating' then rating end desc nulls last, updated_at desc, listing_id
    limit 24 offset v_offset)
  select (select count(*) from visible), coalesce((select jsonb_agg(jsonb_build_object('listingId', listing_id, 'kind', kind, 'title', title, 'description', description, 'category', to_jsonb(category),
      'territory', to_jsonb(territory), 'priceMinor', price_minor, 'currency', currency, 'available', kind = 'service' or stock > 0, 'seller', display_name, 'verified', verified_at is not null, 'rating', rating, 'reviews', reviews,
      'options', (select count(*) from engine.listing_variant v where v.listing_id = page.listing_id and v.active), 'bookable', exists (select 1 from engine.service_schedule s where s.listing_id = page.listing_id))) from page), '[]')
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'listings', v_rows, 'installationId', v_inst, 'reverse', engine.marketplace_feature(v_inst, 'reverse-marketplace'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.marketplace m join engine.saas_category c using (business_id)
      where m.installation_id = v_inst and exists (select 1 from engine.licence_grant g where g.installation_id = v_inst and g.membership_id is null and g.status = 'active' and engine.overlaps(g.category, c.path))), '[]'));
end $$;
create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders']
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_product', 'voiceup_engine_market_review_product', 'voiceup_engine_market_merge_products', 'voiceup_engine_market_products', 'voiceup_engine_market_link_product', 'voiceup_engine_market_product', 'voiceup_engine_market_save_manufacturer', 'voiceup_engine_market_manufacturers', 'voiceup_engine_market_suggest', 'voiceup_engine_market_facets', 'voiceup_engine_market_related', 'voiceup_engine_market_save_search', 'voiceup_engine_market_saved_searches', 'voiceup_engine_market_search_settings'])) or (n.nspname = 'engine' and p.proname in ('near_keys', 'search_words', 'code_ok', 'learn_words', 'find_listings', 'search_groups', 'browse_place', 'brand_for', 'product_json')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop index engine.listing_place_idx;
drop table engine.saved_search, engine.search_count, engine.search_synonym, engine.search_term, engine.product_offer, engine.product, engine.brand, engine.manufacturer;
commit;
