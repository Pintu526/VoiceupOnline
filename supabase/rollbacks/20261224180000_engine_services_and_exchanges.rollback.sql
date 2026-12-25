-- Reverses 20261224180000_engine_services_and_exchanges (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.service_way) or exists (select 1 from engine.owned_pack) or exists (select 1 from engine.now_request) or exists (select 1 from engine.exchange) then raise exception 'Records of engine_services_and_exchanges exist; rollback refused.'; end if; end $$;
drop trigger visit_back on engine.trade_order;
create or replace function public.voiceup_engine_selling_tick(p_limit integer default 100) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.repeat_order; m record; v text; n_placed integer := 0; n_held integer := 0; n_charged integer := 0; n_ended integer := 0; v_most integer := least(greatest(p_limit, 1), 1000);
begin
  for r in select * from engine.repeat_order where status = 'on' and next_on <= current_date order by next_on, repeat_id limit v_most for update skip locked loop
    -- One order that cannot be placed never holds up the others.
    perform engine.as_person(r.account_id); begin v := engine.repeat_once(r); exception when others then v := 'failed'; end; perform engine.as_person(null);
    -- Missing goods are tried again tomorrow, at most a week. A higher price or an unread policy waits for the person.
    update engine.repeat_order set problem = v, next_on = case when v is null then greatest(next_on + every_days, current_date + 1) when v = 'out_of_stock' and next_on > current_date - 7 then next_on else next_on end, status = case when v is null or (v = 'out_of_stock' and next_on > current_date - 7) then 'on' else 'paused' end where repeat_id = r.repeat_id;
    if v is null then n_placed := n_placed + 1; else n_held := n_held + 1; if r.problem is distinct from v then insert into engine.notice (account_id, installation_id, kind, subject_id, title) select r.account_id, r.installation_id, 'repeat_held', r.repeat_id, l.title from engine.listing l where l.listing_id = r.listing_id; end if; end if;
  end loop;
  for m in select x.*, p.installation_id, p.name from engine.member x join engine.member_plan p using (plan_id) where x.status in ('active', 'leaving') and x.period_end <= now() + interval '7 days' order by x.period_end, x.member_id limit v_most for update of x skip locked loop
    if m.status = 'active' and m.price_minor > 0 then
      insert into engine.member_charge (member_id, starts, ends, amount_minor) values (m.member_id, m.period_end, m.period_end + case m.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end, m.price_minor) on conflict (member_id, starts) do nothing;
      if found then n_charged := n_charged + 1; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (m.account_id, m.installation_id, 'member_due', m.member_id, m.name); end if;
    elsif m.status = 'active' and m.period_end <= now() then update engine.member set period_end = m.period_end + case m.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end where member_id = m.member_id;
    end if;
    -- The better price stops at the end of what was paid; the plan itself ends a week later.
    if (m.status = 'leaving' and m.period_end <= now()) or (m.status = 'active' and m.price_minor > 0 and m.period_end <= now() - interval '7 days') then
      update engine.member set status = 'ended', ended_at = now() where member_id = m.member_id; update engine.member_charge set status = 'dropped' where member_id = m.member_id and status = 'due'; n_ended := n_ended + 1; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (m.account_id, m.installation_id, 'member_ended', m.member_id, m.name);
    end if;
  end loop;
  return jsonb_build_object('placed', n_placed, 'held', n_held, 'charged', n_charged, 'ended', n_ended);
end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries'] else '{}'::text[] end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_ways', 'voiceup_engine_market_service_ways', 'voiceup_engine_market_book_way', 'voiceup_engine_market_buy_pack', 'voiceup_engine_market_my_packs', 'voiceup_engine_market_stop_pack', 'voiceup_engine_market_ready', 'voiceup_engine_market_need_now', 'voiceup_engine_market_take_now', 'voiceup_engine_market_exchange_choices', 'voiceup_engine_market_ask_exchange', 'voiceup_engine_market_exchange', 'voiceup_engine_market_send_exchange', 'voiceup_engine_market_booking_way']::text[])) or (n.nspname = 'engine' and p.proname = any(array['visit_back', 'packs_renew', 'now_fits']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
drop table engine.exchange, engine.now_request, engine.ready_now, engine.pack_use, engine.owned_pack, engine.visit_pack, engine.booking_way, engine.service_way;
commit;
