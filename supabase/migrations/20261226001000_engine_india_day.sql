-- The Engine day is the day in India.
-- Why: these functions ask the database for "today" (current_date). A hosted database normally lives in UTC, where it is still
-- yesterday until 5:30 in the morning in India. A paid place bought at 00:20 would not be shown until 5:30, and a repeat order
-- would run a day off. Other Engine functions already count in Asia/Kolkata; this brings the rest in line.
-- What: each Engine function that uses current_date runs with the time zone Asia/Kolkata. No function body, table, row,
-- permission or stored time changes. Only the schema "engine" and the functions public.voiceup_engine_* are touched: CampaignOS
-- functions keep the time zone of the database. Running it twice changes nothing.
-- Undo: the same loop with: execute format('alter function %s reset timezone', f.name);
do $$
declare f record; n integer := 0;
begin
  for f in select p.oid::regprocedure as name from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where (s.nspname = 'engine' or s.nspname = 'public' and starts_with(p.proname, 'voiceup_engine_')) and p.prokind = 'f' and p.prosrc ~* '\mcurrent_date\M' order by 1
  loop
    execute format('alter function %s set timezone to %L', f.name, 'Asia/Kolkata'); n := n + 1;
  end loop;
  if n = 0 then raise exception 'No Engine function uses current_date: is the Engine installed here?'; end if;
  raise notice 'Engine day set to India for % functions', n;
end $$;
