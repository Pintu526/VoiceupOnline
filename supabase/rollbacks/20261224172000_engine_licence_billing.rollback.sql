-- Reverses 20261224172000_engine_licence_billing (Development only). Refuses while bills or credits exist.
begin;
do $$ declare f record; begin
  if exists (select 1 from engine.bill) or exists (select 1 from engine.billing where credit_minor > 0) then raise exception 'Bills or credits exist; rollback refused.'; end if;
  drop trigger bill_kept on engine.bill;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'voiceup\_engine\_billing\_%') or (n.nspname = 'engine' and p.proname in ('bill_guard', 'bill_json', 'pays_for', 'payer_name', 'issuer_row', 'period_lines', 'lines_sum', 'make_bill', 'tell_payer', 'close_bill', 'my_agreement', 'change_quote')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.open_plan, engine.bill_reminder, engine.bill, engine.voucher_use, engine.billing, engine.voucher, engine.bill_issuer;
commit;
