-- Reverses 20261224166000_engine_policies (Development only). Refuses while a policy, acceptance or privacy request exists.
begin;
do $$ begin if exists (select 1 from engine.policy_version) or exists (select 1 from engine.privacy_request) or exists (select 1 from engine.policy_setting) then raise exception 'Policy records exist; rollback refused.'; end if; end $$;
drop trigger order_policy_gate on engine.trade_order;
drop trigger listing_policy_gate on engine.listing;
drop trigger application_policy_gate on engine.participant_application;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_policy', 'voiceup_engine_market_policies', 'voiceup_engine_market_consent', 'voiceup_engine_market_policy_settings', 'voiceup_engine_market_privacy_request', 'voiceup_engine_market_answer_privacy', 'voiceup_engine_retention_tick'])) or (n.nspname = 'engine' and p.proname in ('live_policies', 'accepted', 'require_policies', 'policy_gate')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.privacy_request, engine.policy_setting, engine.consent, engine.policy_version;
commit;
