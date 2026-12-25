-- Reverses 20261224151000_engine_after_sales_finance (Development only). Refuses while its business records exist, so they are never dropped silently.
begin;
do $$ begin
  if exists (select 1 from engine.trade_message) or exists (select 1 from engine.order_payment) or exists (select 1 from engine.return_request) or exists (select 1 from engine.dispute) or exists (select 1 from engine.review) or exists (select 1 from engine.ledger_entry) or exists (select 1 from engine.invoice) or exists (select 1 from engine.quotation_counter) then raise exception 'After-sales records exist; rollback refused.'; end if;
end $$;
drop trigger trade_order_changed on engine.trade_order;
drop trigger quotation_changed on engine.quotation;
create or replace function public.voiceup_engine_market_browse(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, engine as $$
declare v_inst uuid; v_category text[]; v_territory text[]; v_q text; v_rows jsonb; v_total bigint; v_offset integer; v_min bigint; v_max bigint;
begin
  select i.installation_id into v_inst from engine.installation i join engine.marketplace m using (installation_id) where i.slug = lower(p_slug) and i.status = 'active';
  if v_inst is null then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_live(v_inst) then perform engine.fail('503', 'installation_unavailable'); end if;
  perform engine.only_keys(p_filter, array['q', 'category', 'territory', 'kind', 'minPriceMinor', 'maxPriceMinor', 'sort', 'offset']);
  v_category := case when p_filter ? 'category' then engine.text_path(p_filter -> 'category') else '{}' end;
  v_territory := case when p_filter ? 'territory' then engine.text_path(p_filter -> 'territory') end;
  v_q := nullif(btrim(left(coalesce(p_filter ->> 'q', ''), 100)), '');
  begin v_offset := least(greatest(coalesce((p_filter ->> 'offset')::integer, 0), 0), 10000); v_min := (p_filter ->> 'minPriceMinor')::bigint; v_max := (p_filter ->> 'maxPriceMinor')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  with visible as (
    select l.*, p.display_name, p.verified_at from engine.listing l join engine.participant_profile p using (membership_id) join engine.membership m using (membership_id)
    where l.installation_id = v_inst and l.status = 'published' and m.status = 'active' and engine.covers(v_category, l.category)
      and (v_territory is null or engine.covers(l.territory, v_territory)) and (p_filter ->> 'kind' is null or l.kind = p_filter ->> 'kind')
      and (v_min is null or l.price_minor >= v_min) and (v_max is null or l.price_minor <= v_max)
      and (v_q is null or position(lower(v_q) in lower(l.title || ' ' || l.description || ' ' || p.display_name)) > 0)
      and engine.marketplace_feature(v_inst, 'listings') and engine.participant_covers(v_inst, l.membership_id, l.territory, l.category)),
  page as (select * from visible order by case when p_filter ->> 'sort' = 'price-asc' then price_minor end asc, case when p_filter ->> 'sort' = 'price-desc' then price_minor end desc, updated_at desc, listing_id
    limit 24 offset v_offset)
  select (select count(*) from visible), coalesce((select jsonb_agg(jsonb_build_object('listingId', listing_id, 'kind', kind, 'title', title, 'description', description, 'category', to_jsonb(category),
      'territory', to_jsonb(territory), 'priceMinor', price_minor, 'currency', currency, 'available', kind = 'service' or stock > 0, 'seller', display_name, 'verified', verified_at is not null)) from page), '[]')
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'listings', v_rows, 'installationId', v_inst, 'reverse', engine.marketplace_feature(v_inst, 'reverse-marketplace'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.marketplace m join engine.saas_category c using (business_id)
      where m.installation_id = v_inst and exists (select 1 from engine.licence_grant g where g.installation_id = v_inst and g.membership_id is null and g.status = 'active' and engine.overlaps(g.category, c.path))), '[]'));
end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_order', 'voiceup_engine_market_send_message', 'voiceup_engine_market_record_payment', 'voiceup_engine_market_request_return', 'voiceup_engine_market_update_return', 'voiceup_engine_market_open_dispute', 'voiceup_engine_market_close_dispute', 'voiceup_engine_market_review', 'voiceup_engine_market_moderate_review', 'voiceup_engine_market_reviews', 'voiceup_engine_market_save_business', 'voiceup_engine_market_issue_invoice', 'voiceup_engine_market_record_settlement', 'voiceup_engine_market_accounts', 'voiceup_engine_market_counter', 'voiceup_engine_market_accept_counter', 'voiceup_engine_market_counters', 'voiceup_engine_market_notices', 'voiceup_engine_market_listing', 'voiceup_engine_market_report', 'voiceup_engine_saas_report', 'voiceup_engine_market_open_disputes']))
        or (n.nspname = 'engine' and p.proname = any(array['tell', 'member_account', 'tell_operators', 'order_side', 'my_order', 'refunded', 'post', 'share_of', 'settle_completed', 'agree_refund', 'write_invoice', 'order_changed', 'quotation_changed', 'trade_report'])) loop
    execute format('drop function %s cascade', f.sig);
  end loop;
end $$;
drop table engine.quotation_counter, engine.invoice, engine.seller_business, engine.ledger_entry, engine.review, engine.order_refund, engine.dispute, engine.return_request, engine.order_payment, engine.trade_message, engine.notice;
commit;
