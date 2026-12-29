-- Rollback of 20261228141500_workspace_subscription_authority.sql. From then on the workspace document alone counts again, and with it the
-- defect: an administrator's browser can change the plan. Use it only to go back to the version before.
-- The record and its history stay as evidence; nothing reads them. No workspace is changed.
begin;
drop trigger aa_voiceup_subscription_authority on public.voiceup_workspaces;
drop trigger aa_voiceup_subscription_record on public.voiceup_workspaces;
do $$
declare v text := pg_get_functiondef('public.voiceup_cp2_commit_authorized_workspace(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text,text,text,uuid)'::regprocedure);
begin execute replace(v, chr(10) || '  perform public.voiceup_permit_subscription_change(p_workspace_id,''platform_admin_save'',p_actor_user_id);', ''); end $$;
drop function public.voiceup_set_workspace_subscription(text, jsonb, integer, text, uuid, text, text);
drop function public.voiceup_guard_subscription_authority();
drop function public.voiceup_record_new_subscription();
drop function public.voiceup_permit_subscription_change(text, text, uuid, text, text);
drop function public.voiceup_check_subscription_change(jsonb, jsonb);
drop function public.voiceup_subscription_plan_limits(text);
drop function public.voiceup_subscription_terms(jsonb);
drop function public.voiceup_subscription_fields();
drop table public.voiceup_subscription_permits;
notify pgrst, 'reload schema';
commit;
