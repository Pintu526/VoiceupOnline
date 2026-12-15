begin read only;
set local statement_timeout = '15s';
select jsonb_build_object(
 'readOnly', current_setting('transaction_read_only'),
 'ledger', (select jsonb_agg(jsonb_build_object('version',version,'name',name) order by version) from supabase_migrations.schema_migrations),
 'functions', (select jsonb_agg(jsonb_build_object('name',p.proname,'definition',pg_get_functiondef(p.oid))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('voiceup_commit_workspace_state_v2','voiceup_is_platform_admin')),
 'foreignKeys', (select jsonb_agg(jsonb_build_object('table',conrelid::regclass::text,'references',confrelid::regclass::text,'definition',pg_get_constraintdef(oid))) from pg_constraint where contype='f' and (confrelid in (to_regclass('public.voiceup_workspaces'),to_regclass('auth.users')) or conrelid in (to_regclass('public.voiceup_campaign_identity_registry'),to_regclass('public.voiceup_campaign_configuration_history'),to_regclass('public.voiceup_public_campaign_index')))),
 'columns', (select jsonb_agg(jsonb_build_object('table',table_name,'column',column_name,'type',data_type)) from information_schema.columns where table_schema='public' and table_name in ('voiceup_accounts','voiceup_account_identifiers','voiceup_account_supporter_links','voiceup_workspace_signup_attributions','voiceup_workspace_members','voiceup_campaign_identity_registry','voiceup_campaign_configuration_history','voiceup_public_campaign_index')),
 'triggers', (select jsonb_agg(jsonb_build_object('table',t.tgrelid::regclass::text,'definition',pg_get_triggerdef(t.oid))) from pg_trigger t where not t.tgisinternal and t.tgrelid in (to_regclass('auth.users'),to_regclass('public.voiceup_workspaces'),to_regclass('public.voiceup_workspace_members')))
) as f01_contracts;
rollback;
