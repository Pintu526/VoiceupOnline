begin read only;
set local statement_timeout = '15s';
select jsonb_build_object(
 'database', current_database(), 'role', current_user, 'readOnly', current_setting('transaction_read_only'),
 'serverVersion', current_setting('server_version'),
 'objects', (select jsonb_agg(jsonb_build_object('name', name, 'exists', to_regclass(name) is not null)) from unnest(array[
  'public.voiceup_workspaces','public.voiceup_workspace_members','public.organization_members','public.workspace_resource_members',
  'public.voiceup_customer_sessions','public.voiceup_campaign_identity_registry','public.voiceup_campaign_configuration_history',
  'public.voiceup_public_campaign_index','public.voiceup_otp_policies','public.voiceup_otp_challenges','public.voiceup_otp_identity_bindings',
  'public.voiceup_supporter_accounts','public.voiceup_accounts','public.voiceup_account_identifiers','supabase_migrations.schema_migrations'
 ]) as names(name)),
 'columns', (select jsonb_agg(jsonb_build_object('table',table_name,'column',column_name,'type',data_type,'nullable',is_nullable)) from information_schema.columns where table_schema='public' and table_name in (
  'voiceup_workspaces','voiceup_workspace_members','organization_members','workspace_resource_members','voiceup_customer_sessions',
  'voiceup_campaign_identity_registry','voiceup_campaign_configuration_history','voiceup_otp_policies','voiceup_otp_challenges','voiceup_otp_identity_bindings')),
 'functions', (select jsonb_agg(jsonb_build_object('name',p.proname,'args',pg_get_function_identity_arguments(p.oid),'definitionMD5',md5(pg_get_functiondef(p.oid)),'securityDefiner',p.prosecdef,'searchPath',p.proconfig,'authenticatedExecute',has_function_privilege('authenticated',p.oid,'EXECUTE'),'anonExecute',has_function_privilege('anon',p.oid,'EXECUTE'),'serviceExecute',has_function_privilege('service_role',p.oid,'EXECUTE'))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in (
  'voiceup_commit_workspace_state_v2','voiceup_issue_onboarding_email_proof','voiceup_consume_onboarding_email_proof',
  'voiceup_consume_onboarding_otp_v2','voiceup_governance_runtime_policy','voiceup_cp2_jurisdiction_covers','voiceup_is_platform_admin',
  'voiceup_cp2_commit_authorized_workspace','voiceup_cp2_commit_workspace_core','voiceup_reserve_otp_challenge','voiceup_record_otp_attempt')),
 'rls', (select jsonb_agg(jsonb_build_object('table',c.relname,'enabled',c.relrowsecurity,'forced',c.relforcerowsecurity)) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('voiceup_workspaces','voiceup_workspace_members','workspace_resource_members','voiceup_customer_sessions','voiceup_campaign_identity_registry','voiceup_otp_identity_bindings')),
 'policies', (select jsonb_agg(jsonb_build_object('table',tablename,'name',policyname,'command',cmd,'roles',roles,'permissive',permissive,'using',qual,'check',with_check)) from pg_policies where schemaname='public' and tablename in ('voiceup_workspaces','voiceup_workspace_members','workspace_resource_members','voiceup_customer_sessions','voiceup_campaign_identity_registry','voiceup_otp_identity_bindings')),
 'indexes', (select jsonb_agg(jsonb_build_object('table',tablename,'name',indexname,'definition',indexdef)) from pg_indexes where schemaname='public' and tablename in ('voiceup_workspaces','voiceup_workspace_members','voiceup_campaign_identity_registry','voiceup_customer_sessions','voiceup_otp_identity_bindings'))
) as f01_preflight;
rollback;
