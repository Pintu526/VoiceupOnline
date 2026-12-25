-- Reverses 20261224167000_engine_connections (Development only). Refuses while a connection exists.
begin;
do $$ begin if exists (select 1 from engine.connection) then raise exception 'Connections exist; rollback refused.'; end if; end $$;
drop trigger trade_event_delivered on engine.trade_event;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_connect', 'voiceup_engine_market_connections', 'voiceup_engine_market_set_connection', 'voiceup_engine_market_resend', 'voiceup_engine_connection_work', 'voiceup_engine_connection_done', 'voiceup_engine_connection_call'])) or (n.nspname = 'engine' and p.proname in ('queue_deliveries', 'my_connection')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.connection_delivery, engine.connection;
commit;
