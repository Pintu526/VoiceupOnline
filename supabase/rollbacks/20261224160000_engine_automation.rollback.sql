-- Reverses 20261224160000_engine_automation (Development only). Refuses while runs or tasks exist, so their history is never dropped silently.
begin;
do $$ begin
  if exists (select 1 from engine.workflow_run) or exists (select 1 from engine.workflow_task) then raise exception 'Workflow records exist; rollback refused.'; end if;
end $$;
do $$ declare t record; f record; begin
  for t in select tgname, tgrelid::regclass rel from pg_trigger where not tgisinternal and tgfoid = 'engine.workflow_hook()'::regprocedure loop execute format('drop trigger %I on %s', t.tgname, t.rel); end loop;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_workflow_tick', 'voiceup_engine_market_save_workflow', 'voiceup_engine_market_set_workflow', 'voiceup_engine_market_run_workflow', 'voiceup_engine_market_workflows', 'voiceup_engine_market_workflow_version',
          'voiceup_engine_market_workflow_runs', 'voiceup_engine_market_control_run', 'voiceup_engine_market_tasks', 'voiceup_engine_market_answer_workflow', 'voiceup_engine_market_finish_task']))
        or (n.nspname = 'engine' and (p.proname like 'workflow\_%' or p.proname in ('my_workflow', 'require_operator'))) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.order_mark, engine.workflow_task, engine.workflow_action, engine.workflow_history, engine.workflow_run, engine.workflow_version, engine.workflow;
commit;
