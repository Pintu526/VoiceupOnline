-- Reverses 20261224186000_engine_rules_and_reminders (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.word_rule) or exists (select 1 from engine.word_flag) or exists (select 1 from engine.case_file) or exists (select 1 from engine.basket_setting) or exists (select 1 from engine.report_time) or exists (select 1 from engine.request_repeat) then raise exception 'Records of engine_rules_and_reminders exist; rollback refused.'; end if; end $$;
drop trigger listing_word_check on engine.listing;
drop trigger listing_other_word_check on engine.listing_words;
create or replace function engine.message_tidy() returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare a integer; b integer;
begin
  delete from engine.message_out where finished_at < now() - interval '90 days'; get diagnostics a = row_count; update engine.ai_run set status = 'failed', problem = 'no_answer', cost_minor = estimate_minor, finished_at = now() where status = 'asked' and at < now() - interval '15 minutes'; get diagnostics b = row_count; return jsonb_build_object('removed', a, 'closed', b, 'freeTimes', engine.slot_tick());
end $$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports', 'customerNotes', 'makerClaims', 'messageSetting', 'messagesSent', 'helperUses', 'remarks', 'layout', 'helpPages', 'helpFiles', 'serviceNotes', 'supportAsked'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges', 'myCustomerNotes', 'team', 'counterSales'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests', 'messageChoices', 'myHelpFiles', 'waitingFor'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
create or replace function public.voiceup_engine_market_restore(p_installation_id uuid, p_sections jsonb, p_trial boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_kinds text[] := array['pageImages', 'look', 'collections', 'records', 'pages', 'forms', 'manufacturers', 'products', 'synonyms', 'workflows', 'memberPlans', 'plans', 'coupons', 'policies', 'helpTopics', 'trustNeeds', 'rewardSetting', 'rewardLevels', 'gifts', 'supplySetting', 'layout', 'helpPages']; k text; x jsonb; v_old text; v_new text; v_rows jsonb := '[]'; v_wait jsonb; v_next jsonb; v_code text; v_detail text; v_pass integer; v_moved boolean;
begin
  perform engine.require_operator(p_installation_id); perform engine.require_trading(p_installation_id, 'listings');
  if jsonb_typeof(p_sections) is distinct from 'object' or p_trial is null or exists (select 1 from jsonb_each(p_sections) e where e.key <> all(v_kinds) or jsonb_typeof(e.value) <> 'array') then perform engine.fail('400', 'invalid_import'); end if;
  if octet_length(p_sections::text) > 12000000 or (select sum(jsonb_array_length(value)) from jsonb_each(p_sections)) > 5000 then perform engine.fail('413', 'import_too_large'); end if;
  perform pg_advisory_xact_lock(hashtextextended('restore:' || p_installation_id, 0));
  begin
    foreach k in array v_kinds loop
      v_wait := coalesce((select jsonb_agg(e order by n) from jsonb_array_elements(coalesce(p_sections -> k, '[]')) with ordinality q(e, n) where jsonb_typeof(e) = 'object' and case k when 'collections' then e -> 'live' = 'true' when 'forms' then e -> 'live' = 'true' when 'products' then e ->> 'status' = 'approved' when 'coupons' then e ->> 'status' = 'active' and e ->> 'membershipId' is null when 'memberPlans' then e ->> 'membershipId' is null and e -> 'active' = 'true' when 'plans' then e ->> 'status' = 'active' when 'trustNeeds' then coalesce(e -> 'active', 'true') = 'true' when 'gifts' then coalesce(e -> 'active', 'true') = 'true' else true end), '[]');
      -- Things may point at each other in any order: what still waits for another is tried again after it.
      for v_pass in 1..12 loop
        v_next := '[]'; v_moved := false;
        for x in select * from jsonb_array_elements(v_wait) loop
          v_old := left(coalesce(x ->> 'imageId', x ->> 'itemId', x ->> 'formId', x ->> 'manufacturerId', x ->> 'productId', x ->> 'synonymId', x ->> 'workflowId', x ->> 'planId', x ->> 'couponId', x ->> 'needId', x ->> 'levelId', x ->> 'giftId', x ->> 'policyKey', x ->> 'key', x ->> 'slug', md5(x::text)), 200);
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
create or replace function engine.restore_one(p_installation uuid, p_kind text, x jsonb) returns text language plpgsql set search_path = pg_catalog, engine as $$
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
  when 'look' then
    r := x - '_why' - '_at'; if r ? 'logo' then r := r || jsonb_build_object('logo', (select new_id from engine.restored where installation_id = p_installation and kind = 'pageImages' and old_id = x ->> 'logo')); end if;
    perform public.voiceup_engine_market_save_look(p_installation, jsonb_strip_nulls(r)); return 'look';
  when 'helpPages' then
    if exists (select 1 from engine.help_article where installation_id = p_installation and title ->> 'en' = x -> 'title' ->> 'en') then return null; end if; return public.voiceup_engine_market_save_article(p_installation, null, engine.keys_of(x, array['title', 'body', 'topic', 'place', 'live']), null) ->> 'articleId';
  when 'layout' then
    if exists (select 1 from engine.portal_layout where installation_id = p_installation and portal = x ->> 'portal') then return null; end if; perform public.voiceup_engine_market_layout(p_installation, x ->> 'portal', engine.keys_of(x, array['sections', 'hidden'])); return x ->> 'portal';
  when 'helpTopics' then perform public.voiceup_engine_market_help_settings(p_installation, engine.keys_of(x, array['answerHours', 'topics'])); return 'help';
  when 'supplySetting' then perform public.voiceup_engine_market_drop_setting(p_installation, engine.keys_of(x, array['open', 'nameSupplier', 'supplierBps'])); return 'supply';
  when 'trustNeeds' then
    if exists (select 1 from engine.trust_need where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if;
    return public.voiceup_engine_market_save_need(p_installation, null, engine.keys_of(x, array['name', 'help', 'kind', 'needed', 'public', 'dated'])) ->> 'needId';
  when 'rewardSetting' then
    if exists (select 1 from engine.reward_setting where installation_id = p_installation) then return null; end if; perform public.voiceup_engine_market_save_rewards(p_installation, 'setting', null, engine.keys_of(x, array['active', 'currency', 'minorPerPoint', 'pointWorthMinor', 'leastPoints', 'restDays', 'friendPoints', 'inviterPoints', 'inviteLeastMinor', 'inviteMonthCap', 'partnerBps', 'partnerDays', 'terms'])); return 'rewards';
  when 'rewardLevels' then
    if exists (select 1 from engine.reward_level where installation_id = p_installation and (lower(name) = lower(x ->> 'name') or points = (x ->> 'points')::integer)) then return null; end if; return public.voiceup_engine_market_save_rewards(p_installation, 'level', null, engine.keys_of(x, array['name', 'points'])) ->> 'id';
  when 'gifts' then
    if exists (select 1 from engine.gift where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if; r := engine.keys_of(x, array['name', 'about', 'points', 'stock']);
    if x ->> 'levelId' is not null then select new_id into v from engine.restored where installation_id = p_installation and kind = 'rewardLevels' and old_id = x ->> 'levelId'; if v is null then perform engine.fail('422', 'waits_for_another'); end if; r := r || jsonb_build_object('levelId', v); end if;
    return public.voiceup_engine_market_save_rewards(p_installation, 'gift', null, r) ->> 'id';
  when 'policies' then
    if exists (select 1 from engine.policy_version where installation_id = p_installation and policy_key = x ->> 'policyKey') then return null; end if;
    perform public.voiceup_engine_market_save_policy(p_installation, x ->> 'policyKey', engine.keys_of(x, array['body', 'neededTo', 'reviewedBy']), 0); return x ->> 'policyKey';
  end case;
end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_word_rules', 'voiceup_engine_market_case_files', 'voiceup_engine_market_trending', 'voiceup_engine_market_basket_reminder', 'voiceup_engine_market_report_time', 'voiceup_engine_market_repeat_request']::text[])) or (n.nspname = 'engine' and p.proname = any(array['words_in', 'word_check', 'report_next', 'own_time_tick']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
drop table engine.request_repeat, engine.report_time, engine.basket_told, engine.basket_setting, engine.case_file, engine.word_flag, engine.word_rule;
commit;
