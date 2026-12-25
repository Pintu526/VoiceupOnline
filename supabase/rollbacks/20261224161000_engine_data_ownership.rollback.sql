-- Reverses 20261224161000_engine_data_ownership (Development only). Refuses while export or import records exist.
begin;
do $$ begin if exists (select 1 from engine.data_export) or exists (select 1 from engine.data_import) then raise exception 'Export or import records exist; rollback refused.'; end if; end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_export', 'voiceup_engine_saas_export', 'voiceup_engine_export_page', 'voiceup_engine_market_exports', 'voiceup_engine_market_import', 'voiceup_engine_market_imports', 'voiceup_engine_market_undo_import']))
        or (n.nspname = 'engine' and p.proname in ('camel', 'export_label', 'export_sections', 'export_withheld', 'export_extra', 'export_rows', 'export_allowed', 'export_begin')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.data_import, engine.data_export;
commit;
