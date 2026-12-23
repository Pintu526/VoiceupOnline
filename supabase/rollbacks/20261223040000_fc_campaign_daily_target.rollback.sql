-- Rollback for 20261223040000_fc_campaign_daily_target.sql
begin;
drop function if exists public.voiceup_fc_set_campaign_target_v1(text, text, integer, integer);
drop function if exists public.voiceup_fc_get_campaign_target_v1(text, text);
drop table if exists public.voiceup_fc_campaign_targets;
commit;
