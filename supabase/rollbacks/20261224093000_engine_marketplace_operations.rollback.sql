-- Reverses 20261224093000 (Development only). Refuses while trading records exist, so they are never dropped silently.
begin;
do $$ begin
  if exists (select 1 from engine.participant_profile) or exists (select 1 from engine.participant_application) or exists (select 1 from engine.buyer_requirement) then raise exception 'Marketplace records exist; rollback refused.'; end if;
end $$;
create or replace function engine.marketplace_usage(p_installation uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('admins', engine.portal_holders(p_installation, 'admin', null), 'sellers', engine.portal_holders(p_installation, 'seller', null),
    'providers', engine.portal_holders(p_installation, 'provider', null))
$$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'voiceup\_engine\_market\_%')
        or (n.nspname = 'engine' and p.proname = any(array['log_trade', 'selling_role', 'my_selling_membership', 'owns_membership', 'membership_scope_covers', 'require_trading', 'require_right', 'create_order', 'eligible_supplier'])) loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop table engine.trade_event, engine.trade_order, engine.quotation, engine.buyer_requirement, engine.listing, engine.participant_application, engine.participant_profile;
commit;
