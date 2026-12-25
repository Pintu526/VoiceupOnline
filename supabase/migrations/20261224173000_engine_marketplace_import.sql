-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): a marketplace's own export can be brought into another marketplace. Extends 20261224172000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- Everything the owner designed comes along: pictures, collections with their records, pages, forms, products, manufacturers, search words,
-- automations (switched off), member plans, coupons, plans for sellers and policies. Each piece goes through the same function a person would use,
-- so no rule can be passed by. Trade (orders, money, people) stays where it happened, and sellers bring their own listings.
begin;

create table engine.restored (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, kind text not null, old_id text not null check (char_length(old_id) between 1 and 200), new_id text not null, at timestamptz not null default now(),
  primary key (installation_id, kind, old_id)
);
do $$ declare r text; begin
  alter table engine.restored enable row level security; revoke all on engine.restored from public;
  foreach r in array array['anon', 'authenticated'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.restored from %I', r); end if; end loop;
end $$;

create function engine.keys_of(p jsonb, p_keys text[]) returns jsonb language sql immutable set search_path = pg_catalog as $$ select coalesce(jsonb_object_agg(key, value) filter (where key = any(p_keys) and value <> 'null'), '{}') from jsonb_each(p) $$;
-- Brings in one row. Returns the new id, or null when the same thing is here already.
create function engine.restore_one(p_installation uuid, p_kind text, x jsonb) returns text language plpgsql set search_path = pg_catalog, engine as $$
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
  when 'policies' then
    if exists (select 1 from engine.policy_version where installation_id = p_installation and policy_key = x ->> 'policyKey') then return null; end if;
    perform public.voiceup_engine_market_save_policy(p_installation, x ->> 'policyKey', engine.keys_of(x, array['body', 'neededTo', 'reviewedBy']), 0); return x ->> 'policyKey';
  end case;
end $$;
create function engine.restore_name(p_kind text, x jsonb) returns text language sql immutable set search_path = pg_catalog as $$
  select left(coalesce(case p_kind when 'pages' then x ->> 'slug' when 'collections' then x -> 'definition' -> 'name' ->> 'en' when 'records' then x ->> 'collection' || ': ' || coalesce((select min(a.value) from jsonb_each_text(case when jsonb_typeof(x -> 'answers') = 'object' then x -> 'answers' else '{}' end) a where a.key in ('name', 'title')), x ->> 'itemId') when 'forms' then x ->> 'entity' || ' ' || (x ->> 'category') when 'synonyms' then x ->> 'words' when 'policies' then x ->> 'policyKey' when 'coupons' then x ->> 'code' else coalesce(x ->> 'name', x ->> 'title') end, '?'), 120)
$$;
create function public.voiceup_engine_market_restore(p_installation_id uuid, p_sections jsonb, p_trial boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_kinds text[] := array['pageImages', 'collections', 'records', 'pages', 'forms', 'manufacturers', 'products', 'synonyms', 'workflows', 'memberPlans', 'plans', 'coupons', 'policies']; k text; x jsonb; v_old text; v_new text; v_rows jsonb := '[]'; v_wait jsonb; v_next jsonb; v_code text; v_detail text; v_pass integer; v_moved boolean;
begin
  perform engine.require_operator(p_installation_id); perform engine.require_trading(p_installation_id, 'listings');
  if jsonb_typeof(p_sections) is distinct from 'object' or p_trial is null or exists (select 1 from jsonb_each(p_sections) e where e.key <> all(v_kinds) or jsonb_typeof(e.value) <> 'array') then perform engine.fail('400', 'invalid_import'); end if;
  if octet_length(p_sections::text) > 12000000 or (select sum(jsonb_array_length(value)) from jsonb_each(p_sections)) > 5000 then perform engine.fail('413', 'import_too_large'); end if;
  perform pg_advisory_xact_lock(hashtextextended('restore:' || p_installation_id, 0));
  begin
    foreach k in array v_kinds loop
      v_wait := coalesce((select jsonb_agg(e order by n) from jsonb_array_elements(coalesce(p_sections -> k, '[]')) with ordinality q(e, n) where jsonb_typeof(e) = 'object' and case k when 'collections' then e -> 'live' = 'true' when 'forms' then e -> 'live' = 'true' when 'products' then e ->> 'status' = 'approved' when 'coupons' then e ->> 'status' = 'active' and e ->> 'membershipId' is null when 'memberPlans' then e ->> 'membershipId' is null and e -> 'active' = 'true' when 'plans' then e ->> 'status' = 'active' else true end), '[]');
      -- Things may point at each other in any order: what still waits for another is tried again after it.
      for v_pass in 1..12 loop
        v_next := '[]'; v_moved := false;
        for x in select * from jsonb_array_elements(v_wait) loop
          v_old := left(coalesce(x ->> 'imageId', x ->> 'itemId', x ->> 'formId', x ->> 'manufacturerId', x ->> 'productId', x ->> 'synonymId', x ->> 'workflowId', x ->> 'planId', x ->> 'couponId', x ->> 'policyKey', x ->> 'key', x ->> 'slug', md5(x::text)), 200);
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

create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms', 'rentals', 'memberPlans', 'collections', 'records', 'pages', 'pageImages', 'parcels', 'policies']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers', 'digitalGoods', 'digitalKeys', 'rentals', 'memberPlans', 'planMembers', 'parcels', 'weights']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches', 'rentals', 'memberships', 'repeatOrders', 'records', 'parcels', 'addresses']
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
    when 'parcels' then 'select p.parcel_id::text, engine.camel(to_jsonb(p) - ''code'' - ''wrong_codes'') || jsonb_build_object(''events'', (select jsonb_agg(engine.camel(to_jsonb(e) - ''source_key'' - ''parcel_id'' - ''event_id'') order by e.event_id) from engine.parcel_event e where e.parcel_id = p.parcel_id)) from engine.parcel p join engine.trade_order o using (order_id) where o.installation_id = $1' || case p_scope when 'seller' then ' and o.membership_id in ' || s.mine when 'buyer' then ' and o.buyer_account = $2' else '' end
    when 'weights' then 'select w.listing_id::text, engine.camel(to_jsonb(w)) from engine.listing_weight w join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'addresses' then 'select a.address_id::text, engine.camel(to_jsonb(a) - ''account_id'') from engine.address a where a.account_id = $2 and $1 is not null'
    when 'policies' then 'select v.policy_key, engine.camel(to_jsonb(v) - ''created_by'' - ''installation_id'') from (select distinct on (policy_key) * from engine.policy_version where installation_id = $1 and effective_at <= now() order by policy_key, version desc) v where true'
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

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = 'voiceup_engine_market_restore') or (n.nspname = 'engine' and p.proname in ('keys_of', 'restore_one', 'restore_name', 'export_sections', 'export_extra')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
commit;
