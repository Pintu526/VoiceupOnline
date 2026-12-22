-- Development rollback for 20261219010000_engine_platform_foundation and 20261219010100_engine_registry_seed.
-- Removes only Engine platform objects. CampaignOS objects and public.voiceup_engine_applications are untouched.
-- Do not run where installations hold live business data; Engine data is forward-repaired, not dropped, after go-live.
begin;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'voiceup\_engine\_%'
             and p.proname not in ('voiceup_engine_applications', 'voiceup_engine_save_application') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop schema if exists engine cascade;
commit;
