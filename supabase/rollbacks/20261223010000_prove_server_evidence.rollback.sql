-- Rollback for 20261223010000_prove_server_evidence.sql
begin;
drop function if exists public.voiceup_prove_add_milestone(text, text, text, text, text, text, date, text);
drop function if exists public.voiceup_prove_verify_evidence(text, text, uuid, integer, text);
drop function if exists public.voiceup_prove_add_evidence(text, text, text, text, text, text, text, date, text, text);
drop function if exists public.voiceup_prove_get_state(text, text);
drop table if exists public.voiceup_prove_milestones;
drop table if exists public.voiceup_prove_evidence_items;
commit;
