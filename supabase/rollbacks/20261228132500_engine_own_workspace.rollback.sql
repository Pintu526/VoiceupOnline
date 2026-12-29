-- Rollback of 20261228132500_engine_own_workspace.sql: the start from Engine goes, the trial rule is per workspace again.
-- Workspaces that customers already have stay, with their administrators and businesses: nothing of a customer is removed.
begin;
do $$
declare v text := pg_get_functiondef('public.voiceup_engine_saas_create_business(jsonb,text)'::regprocedure);
begin
  v := replace(v, '  perform pg_advisory_xact_lock(hashtextextended(''engine.saas-trial:'' || v_actor::text, 0));' || chr(10), '');
  v := replace(v, 'x.workspace_id = v_workspace or x.created_by = v_actor)', 'x.workspace_id = v_workspace)');
  execute v;
end $$;
create or replace function engine.actor_is_workspace_admin(p_user uuid, p_workspace_id text) returns boolean language sql stable
set search_path = pg_catalog, public as $$
  select exists (select 1 from public.voiceup_workspace_members m where m.user_id = p_user
                 and m.workspace_id = p_workspace_id and m.role in ('platform_owner', 'workspace_admin'))
$$;
drop function public.voiceup_engine_start_workspace(text);
drop function engine.own_workspace_id(uuid);
notify pgrst, 'reload schema';
commit;
