-- Reverses 20261224162000_engine_payments (Development only). Refuses while payment records exist: money records are never dropped.
begin;
do $$ begin
  if exists (select 1 from engine.payment_intent) or exists (select 1 from engine.payment_event) or exists (select 1 from engine.order_pay_choice) or exists (select 1 from engine.order_payment where method in ('online', 'cash_on_delivery')) then raise exception 'Payment records exist; rollback refused.'; end if;
end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_save_payment_account', 'voiceup_engine_market_save_cod', 'voiceup_engine_market_start_payment', 'voiceup_engine_commercial_start_payment', 'voiceup_engine_market_choose_cod', 'voiceup_engine_market_pay_options', 'voiceup_engine_market_refund_online',
          'voiceup_engine_payment_work', 'voiceup_engine_payment_sent', 'voiceup_engine_payment_account_secret', 'voiceup_engine_payment_event', 'voiceup_engine_payment_practice', 'voiceup_engine_payments']))
        or (n.nspname = 'engine' and p.proname in ('order_due', 'new_intent', 'online_refundable', 'give_back')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.order_pay_choice, engine.cash_on_delivery, engine.payment_refund, engine.payment_event, engine.payment_intent, engine.payment_account;
alter table engine.order_payment drop constraint order_payment_method_check;
alter table engine.order_payment add constraint order_payment_method_check check (method in ('cash', 'bank_transfer', 'upi', 'cheque', 'other'));
commit;
