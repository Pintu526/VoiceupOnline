-- Reverses 20261224179000_engine_sellers_and_trust (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.trust_paper) or exists (select 1 from engine.private_seller) or exists (select 1 from engine.enquiry) then raise exception 'Records of engine_sellers_and_trust exist; rollback refused.'; end if; end $$;
drop trigger private_kept on engine.listing;
create or replace function engine.participant_covers(p_installation uuid, p_membership uuid, p_territory text[], p_category text[]) returns boolean
language sql stable set search_path = pg_catalog, engine as $$
  select engine.marketplace_covers(p_installation, p_territory, p_category) and case
    when exists (select 1 from engine.commercial_subscription s where s.membership_id = p_membership and s.subject_type = 'participant' and s.status <> 'cancelled') then
      exists (select 1 from engine.commercial_subscription s join engine.licence_grant g on g.membership_id = s.membership_id and g.status = 'active'
        where s.membership_id = p_membership and engine.subscription_live(s)
          and engine.covers(g.territory, p_territory) and engine.covers(g.category, p_category))
    else not exists (select 1 from engine.commercial_plan p where p.issuer_type = 'marketplace' and p.issuer_id = p_installation and p.status = 'active') end
$$;
create or replace function public.voiceup_engine_market_verify_participant(p_installation_id uuid, p_membership_id uuid, p_verified boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') then perform engine.fail('404', 'marketplace_not_found'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  update engine.participant_profile set verified_by = case when p_verified then auth.uid() end, verified_at = case when p_verified then now() end
    where installation_id = p_installation_id and membership_id = p_membership_id;
  if not found then perform engine.fail('404', 'participant_not_found'); end if;
  perform engine.log_trade(p_installation_id, 'profile', p_membership_id, case when p_verified then 'verified' else 'verification_removed' end, jsonb_build_object('reason', btrim(p_reason)));
  return jsonb_build_object('membershipId', p_membership_id, 'verified', coalesce(p_verified, false));
end $$;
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
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders'] when 'buyer' then array['points', 'choices', 'seen'] else '{}'::text[] end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_pause_seller', 'voiceup_engine_market_trust', 'voiceup_engine_market_save_need', 'voiceup_engine_market_add_paper', 'voiceup_engine_market_paper_step', 'voiceup_engine_market_paper_file', 'voiceup_engine_trust_tick', 'voiceup_engine_market_seller', 'voiceup_engine_market_sellers', 'voiceup_engine_market_private_rule', 'voiceup_engine_market_sell_privately', 'voiceup_engine_market_ask_about', 'voiceup_engine_market_enquiry', 'voiceup_engine_market_enquiries', 'voiceup_engine_market_save_request_extra', 'voiceup_engine_market_invite_supplier', 'voiceup_engine_market_request_extras']::text[])) or (n.nspname = 'engine' and p.proname = any(array['papers_missing', 'private_kept']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
drop table engine.enquiry_message, engine.enquiry, engine.request_invite, engine.request_extra, engine.private_seller, engine.private_rule, engine.trust_paper, engine.trust_need, engine.seller_pause;
commit;
