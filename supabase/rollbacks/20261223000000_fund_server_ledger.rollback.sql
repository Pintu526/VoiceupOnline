-- Rollback for 20261223000000_fund_server_ledger.sql
-- Removes only CampaignOS Fund server ledger RPCs and tables introduced by that migration.

begin;

drop function if exists public.voiceup_fund_transition_entry(text, text, uuid, text, integer, text);
drop function if exists public.voiceup_fund_record_entry(text, text, text, text, text, text, bigint, text, text, text, date, text);
drop function if exists public.voiceup_fund_archive_budget(text, text, uuid);
drop function if exists public.voiceup_fund_upsert_budget(text, text, text, bigint, text, text);
drop function if exists public.voiceup_fund_get_state(text, text);
drop function if exists public.voiceup_can_manage_fund(text, text);

drop table if exists public.voiceup_fund_audit_events;
drop table if exists public.voiceup_fund_entries;
drop table if exists public.voiceup_fund_budgets;

commit;
