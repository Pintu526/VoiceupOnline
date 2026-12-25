-- Reverses 20261224182000_engine_customers_and_advice (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.customer_note) or exists (select 1 from engine.maker_claim) or exists (select 1 from engine.shop_part) then raise exception 'Records of engine_customers_and_advice exist; rollback refused.'; end if; end $$;
delete from engine.field_answer where entity = 'application'; delete from engine.field_form_version where form_id in (select form_id from engine.field_form where entity = 'application'); delete from engine.field_form where entity = 'application';
alter table engine.field_form drop constraint field_form_entity_check;
alter table engine.field_form add constraint field_form_entity_check check (entity in ('listing', 'request'));
alter table engine.field_answer drop constraint field_answer_entity_check;
alter table engine.field_answer add constraint field_answer_entity_check check (entity in ('listing', 'request'));
create or replace function public.voiceup_engine_market_save_form(p_installation_id uuid, p_entity text, p_category jsonb, p_fields jsonb, p_expected_version integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_category text[]; q engine.field_form; v_problem text; v_key text;
begin
  perform engine.require_operator(p_installation_id);
  if p_entity is null or p_entity not in ('listing', 'request') then perform engine.fail('400', 'invalid_input'); end if;
  v_category := case when p_category = '[]' then '{}' else engine.text_path(p_category) end;
  if cardinality(v_category) > 0 and not exists (select 1 from engine.marketplace m join engine.saas_category c using (business_id) where m.installation_id = p_installation_id and c.path = v_category) then perform engine.fail('422', 'category_not_offered'); end if;
  v_problem := engine.form_problem(p_fields);
  if v_problem is not null then perform engine.fail('422', 'form_invalid', v_problem); end if;
  perform pg_advisory_xact_lock(hashtextextended('form:' || p_installation_id || p_entity, 0));
  -- A key may mean only one thing along any path of categories.
  select f ->> 'key' into v_key from jsonb_array_elements(p_fields) f where exists (select 1 from engine.field_form o join engine.field_form_version v on v.form_id = o.form_id and v.version = o.live_version, jsonb_array_elements(v.fields) g
    where o.installation_id = p_installation_id and o.entity = p_entity and o.category <> v_category and engine.overlaps(o.category, v_category) and g ->> 'key' = f ->> 'key') limit 1;
  if v_key is not null then perform engine.fail('422', 'field_used_elsewhere', v_key); end if;
  insert into engine.field_form (installation_id, entity, category) values (p_installation_id, p_entity, v_category) on conflict do nothing;
  select * into q from engine.field_form where installation_id = p_installation_id and entity = p_entity and category = v_category for update;
  if q.latest_version is distinct from coalesce(p_expected_version, 0) then perform engine.fail('409', 'form_version_conflict', q.latest_version::text); end if;
  insert into engine.field_form_version (form_id, version, fields, created_by) values (q.form_id, q.latest_version + 1, p_fields, auth.uid());
  update engine.field_form set latest_version = latest_version + 1, live_version = latest_version + 1, updated_at = now() where form_id = q.form_id;
  return jsonb_build_object('formId', q.form_id, 'version', q.latest_version + 1);
end $$;
create or replace function public.voiceup_engine_market_apply(p_installation_id uuid, p_kind text, p_display_name text, p_about text default '')
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_account uuid := engine.actor_account(auth.uid()); v_id uuid;
begin
  perform engine.require_trading(p_installation_id, 'listings');
  if v_account is null then perform engine.fail('422', 'actor_account_required'); end if;
  if p_kind is null or p_kind not in ('product', 'service') or engine.selling_role(p_installation_id, p_kind) is null then perform engine.fail('422', 'portal_not_offered'); end if;
  if engine.my_selling_membership(p_installation_id, p_kind) is not null then perform engine.fail('409', 'already_participant'); end if;
  if (select count(*) from engine.participant_application where account_id = v_account and created_at > now() - interval '1 day') >= 20 then perform engine.fail('429', 'too_many_applications'); end if;
  begin
    insert into engine.participant_application (installation_id, account_id, kind, display_name, about) values (p_installation_id, v_account, p_kind, btrim(p_display_name), coalesce(p_about, '')) returning application_id into v_id;
  exception when unique_violation then perform engine.fail('409', 'application_pending'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_profile'); end;
  perform engine.log_trade(p_installation_id, 'application', v_id, 'submitted');
  return jsonb_build_object('applicationId', v_id, 'status', 'pending');
end $$;
create or replace function public.voiceup_engine_market_answers(p_subject_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare a engine.field_answer; l engine.listing; r engine.buyer_requirement; v_operator boolean; v_category text[];
begin
  select * into a from engine.field_answer where subject_id = p_subject_id;
  if not found then return '[]'; end if;
  v_operator := auth.uid() is not null and engine.can(auth.uid(), a.installation_id, 'engine.installation.manage');
  if a.entity = 'listing' then
    select * into l from engine.listing where listing_id = p_subject_id; v_category := l.category;
    if not (v_operator or engine.owns_membership(l.membership_id) or (l.status = 'published' and engine.marketplace_live(l.installation_id))) then return '[]'; end if;
  else
    select * into r from engine.buyer_requirement where requirement_id = p_subject_id; v_category := r.category;
    if auth.uid() is null or not (v_operator or r.buyer_account = engine.actor_account(auth.uid()) or engine.eligible_supplier(r) is not null) then return '[]'; end if;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('field', f, 'answer', a.answers -> (f ->> 'key')) order by n) from jsonb_array_elements(engine.form_fields(a.installation_id, a.entity, v_category)) with ordinality x(f, n) where a.answers ? (f ->> 'key')), '[]');
end $$;
create or replace function public.voiceup_engine_market_browse(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, engine as $$
declare v_inst uuid := engine.browse_place(p_slug); v_rows jsonb; v_total bigint; v_offset integer; v_groups jsonb; v_words text[]; v_near jsonb; v_corrected jsonb; v_sort text; v_ids uuid[];
begin
  -- Refusals of the parts live in browse_place (marketplace_not_found, installation_unavailable, marketplace_live) and find_listings (invalid_filter).
  begin v_offset := least(greatest(coalesce((p_filter ->> 'offset')::integer, 0), 0), 10000); exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  v_words := engine.search_words(p_filter ->> 'q'); v_groups := engine.search_groups(v_inst, p_filter ->> 'q', false); v_sort := coalesce(p_filter ->> 'sort', case when cardinality(v_words) > 0 then 'best' else 'new' end);
  for i in 1..2 loop
    select max(x.total), array_agg(x.listing_id order by x.place) into v_total, v_ids from (select f.listing_id, count(*) over () total, row_number() over (order by case when v_sort = 'best' then f.score end desc nulls last, case when v_sort = 'price-asc' then l.price_minor end asc, case when v_sort = 'price-desc' then l.price_minor end desc, case when v_sort in ('rating', 'best') then f.rating end desc nulls last,
        case when v_sort = 'popular' then (select count(*) from engine.trade_order o where o.listing_id = f.listing_id and o.status <> 'cancelled' and o.created_at > now() - interval '60 days') end desc nulls last, l.updated_at desc, f.listing_id) place
      from engine.find_listings(v_inst, p_filter, v_groups) f join engine.listing l using (listing_id)) x where x.place > v_offset and x.place <= v_offset + 24;
    exit when i = 2 or v_ids is not null or cardinality(v_words) = 0 or v_offset > 0 or p_filter ->> 'exact' = 'true';
    v_near := engine.search_groups(v_inst, p_filter ->> 'q', true); exit when v_near = v_groups; v_groups := v_near; v_corrected := v_near;
  end loop;
  if v_total is null then select count(*) into v_total from engine.find_listings(v_inst, p_filter, v_groups); end if;
  if v_total = 0 then v_corrected := null; end if;
  if cardinality(v_words) > 0 and v_offset = 0 and (select count(*) from engine.search_count where installation_id = v_inst and day = current_date) < 5000 then
    insert into engine.search_count (installation_id, words, found) values (v_inst, left(array_to_string(v_words, ' '), 100), case when v_corrected is null then v_total else 0 end) on conflict (installation_id, day, words) do update set times = engine.search_count.times + 1, found = excluded.found;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'priceMinor', l.price_minor, 'currency', l.currency, 'available', l.kind = 'service' or l.stock > 0, 'seller', p.display_name, 'verified', p.verified_at is not null,
      'rating', r.rating, 'reviews', coalesce(r.n, 0), 'options', (select count(*) from engine.listing_variant v where v.listing_id = l.listing_id and v.active), 'bookable', exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id),
      'productId', q.product_id, 'brand', b.name, 'condition', o.condition, 'offers', case when q.product_id is not null then (select count(*) from engine.product_offer z join engine.listing y using (listing_id) where z.product_id = q.product_id and y.status = 'published') end) order by x.n), '[]') into v_rows
  from unnest(v_ids) with ordinality x(id, n) join engine.listing l on l.listing_id = x.id join engine.participant_profile p using (membership_id) left join engine.product_offer o on o.listing_id = l.listing_id left join engine.product q on q.product_id = o.product_id and q.status = 'approved' left join engine.brand b using (brand_id)
    left join lateral (select round(avg(v.rating), 1) rating, count(*) n from engine.review v where v.listing_id = l.listing_id and v.status = 'published') r on true; -- limit 24, above
  return jsonb_build_object('total', v_total, 'listings', v_rows, 'installationId', v_inst, 'corrected', v_corrected, 'reverse', engine.marketplace_feature(v_inst, 'reverse-marketplace'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.marketplace m join engine.saas_category c using (business_id)
      where m.installation_id = v_inst and exists (select 1 from engine.licence_grant g where g.installation_id = v_inst and g.membership_id is null and g.status = 'active' and engine.overlaps(g.category, c.path))), '[]'));
end $$;
create or replace function public.voiceup_engine_market_post_requirement(p_installation_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); r engine.buyer_requirement; v_category text[]; v_territory text[]; v_days integer;
begin
  perform engine.require_trading(p_installation_id, 'reverse-marketplace');
  if v_buyer is null then perform engine.fail('422', 'actor_account_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform engine.only_keys(p_input, array['title', 'details', 'category', 'territory', 'quantity', 'budgetMinor', 'shareBudget', 'currency', 'neededBy', 'openDays']);
  perform pg_advisory_xact_lock(hashtextextended('engine.requirement:' || p_installation_id::text || v_buyer::text, 0));
  select * into r from engine.buyer_requirement where installation_id = p_installation_id and buyer_account = v_buyer and creation_key = p_idempotency_key;
  if found then return jsonb_build_object('requirementId', r.requirement_id, 'replayed', true); end if;
  if (select count(*) from engine.buyer_requirement where installation_id = p_installation_id and buyer_account = v_buyer and status = 'open' and expires_at > now()) >= 20 then
    perform engine.fail('429', 'too_many_open_requirements');
  end if;
  v_category := engine.text_path(p_input -> 'category'); v_territory := engine.text_path(p_input -> 'territory');
  perform engine.require_right(p_installation_id, null, v_territory, v_category);
  begin
    v_days := coalesce((p_input ->> 'openDays')::integer, 14);
    if v_days not between 1 and 90 then perform engine.fail('400', 'invalid_requirement', 'openDays'); end if;
    insert into engine.buyer_requirement (installation_id, buyer_account, title, details, category, territory, quantity, budget_minor, share_budget, currency, needed_by, expires_at, creation_key)
    values (p_installation_id, v_buyer, btrim(p_input ->> 'title'), coalesce(p_input ->> 'details', ''), v_category, v_territory, (p_input ->> 'quantity')::integer, (p_input ->> 'budgetMinor')::bigint,
      coalesce((p_input ->> 'shareBudget')::boolean, false), p_input ->> 'currency', (p_input ->> 'neededBy')::date, now() + make_interval(days => v_days), p_idempotency_key) returning * into r;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
    perform engine.fail('400', 'invalid_requirement'); end;
  perform engine.log_trade(p_installation_id, 'requirement', r.requirement_id, 'posted');
  return jsonb_build_object('requirementId', r.requirement_id, 'expiresAt', r.expires_at, 'replayed', false);
end $$;
create or replace function public.voiceup_engine_market_ask_about(p_listing_id uuid, p_body text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; e engine.enquiry; v_me uuid := engine.actor_account(auth.uid());
begin
  select * into l from engine.listing where listing_id = p_listing_id and status = 'published'; if not found then perform engine.fail('404', 'listing_not_found'); end if; perform engine.require_trading(l.installation_id, 'listings'); if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if (select count(*) from engine.enquiry where account_id = v_me and last_at > now() - interval '1 day') >= 20 and not exists (select 1 from engine.enquiry where account_id = v_me and listing_id = p_listing_id) then perform engine.fail('429', 'too_many_messages'); end if;
  insert into engine.enquiry (installation_id, listing_id, account_id) values (l.installation_id, p_listing_id, v_me) on conflict (listing_id, account_id) do update set last_at = now(), waits_for = 'seller' returning * into e;
  return public.voiceup_engine_market_enquiry(e.enquiry_id, p_body);
end $$;
create or replace function public.voiceup_engine_market_sellers(p_installation_id uuid, p_q text, p_category jsonb, p_kind text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_category text[] := case when jsonb_typeof(p_category) = 'array' then engine.text_path(p_category) else '{}' end;
begin
  if not engine.marketplace_feature(p_installation_id, 'listings') then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('membershipId', x.membership_id, 'name', x.display_name, 'about', x.about, 'verified', x.verified_at is not null, 'private', x.private, 'goods', x.goods, 'rating', x.rating, 'completed', x.completed) order by x.verified_at is not null desc, x.rating desc nulls last, x.completed desc, x.display_name) from (
    select p.*, exists (select 1 from engine.private_seller v where v.membership_id = p.membership_id) private, (select count(*) from engine.listing l where l.membership_id = p.membership_id and l.status = 'published' and engine.covers(v_category, l.category)) goods, (select round(avg(r.rating), 1) from engine.review r where r.membership_id = p.membership_id and r.status = 'published') rating, (select count(*) from engine.trade_order o where o.membership_id = p.membership_id and o.status = 'completed') completed
    from engine.participant_profile p join engine.membership m using (membership_id) where p.installation_id = p_installation_id and m.status = 'active' and not exists (select 1 from engine.seller_pause z where z.membership_id = p.membership_id) and (p_kind is null or m.role_key = engine.selling_role(p_installation_id, p_kind)) and (coalesce(btrim(p_q), '') = '' or position(lower(btrim(p_q)) in lower(p.display_name || ' ' || p.about)) > 0)
      and (v_category = '{}' or exists (select 1 from engine.listing l where l.membership_id = p.membership_id and l.status = 'published' and engine.covers(v_category, l.category))) limit 200) x), '[]');
end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests'] else '{}'::text[] end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_customers', 'voiceup_engine_market_customer', 'voiceup_engine_market_note_customer', 'voiceup_engine_market_advice', 'voiceup_engine_market_stock_outlook', 'voiceup_engine_market_match_statement', 'voiceup_engine_market_apply_with', 'voiceup_engine_market_makers', 'voiceup_engine_market_claim_maker', 'voiceup_engine_market_maker_step', 'voiceup_engine_market_copy_goods', 'voiceup_engine_market_parts', 'voiceup_engine_saas_growth']::text[])) or (n.nspname = 'engine' and p.proname = any(array['customer_side', 'part_on']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
drop table engine.shop_part, engine.maker_claim, engine.customer_note;
commit;
