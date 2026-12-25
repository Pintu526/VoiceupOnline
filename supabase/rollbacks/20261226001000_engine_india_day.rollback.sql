-- Undoes 20261226001000_engine_india_day: the same functions follow the time zone of the database again. No row changes.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as name from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where (s.nspname = 'engine' or s.nspname = 'public' and starts_with(p.proname, 'voiceup_engine_')) and p.prokind = 'f' and 'TimeZone=Asia/Kolkata' = any(p.proconfig)
  loop execute format('alter function %s reset timezone', f.name); end loop;
end $$;
