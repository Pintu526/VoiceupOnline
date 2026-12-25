-- Reverses 20261224164000_engine_buying_teams (Development only). Refuses while a team, agreement or quotation history exists.
begin;
do $$ begin if exists (select 1 from engine.buying_team) or exists (select 1 from engine.quotation_history) then raise exception 'Buying records exist; rollback refused.'; end if; end $$;
drop trigger team_award_guard on engine.buyer_requirement;
drop trigger team_order_placed on engine.trade_order;
drop trigger quotation_history_kept on engine.quotation;
drop trigger quotation_counter_kept on engine.quotation_counter;
create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved']
    when 'business' then array['business', 'categories', 'team', 'plans', 'marketplaces', 'licences', 'subscriptions', 'events'] end
$$;
create or replace function engine.export_allowed(p_scope text, p_installation uuid, p_business uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and case p_scope when 'marketplace' then engine.is_installation_admin_any_state(auth.uid(), p_installation)
    when 'business' then engine.saas_can(auth.uid(), p_business, 'manage')
    when 'seller' then exists (select 1 from engine.membership m join engine.participant_profile using (membership_id) where m.installation_id = p_installation and m.account_id = engine.actor_account(auth.uid()))
    when 'buyer' then exists (select 1 from engine.trade_order where installation_id = p_installation and buyer_account = engine.actor_account(auth.uid())) or exists (select 1 from engine.buyer_requirement where installation_id = p_installation and buyer_account = engine.actor_account(auth.uid()))
    else false end
$$;
create or replace function engine.export_extra(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$ select null::text $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and (p.proname like 'voiceup_engine_buying_%' or p.proname = any(array['voiceup_engine_market_answer_agreement', 'voiceup_engine_market_agreements', 'voiceup_engine_market_quotation_history'])))
        or (n.nspname = 'engine' and p.proname in ('buying_place', 'budget_used', 'account_email', 'tell_team', 'supplier_problem', 'keep_quotation_history', 'keep_counter_history', 'team_award_guard', 'team_order_placed', 'my_requisition', 'supplier_record')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop function engine.requisition_json(engine.requisition), engine.agreement_json(engine.supply_agreement);
drop table engine.quotation_history, engine.purchase_order, engine.supply_agreement, engine.team_supplier, engine.requisition_event, engine.requisition, engine.buying_budget, engine.buying_invite, engine.buying_member, engine.buying_team;
drop function engine.agreement_kept();
commit;
