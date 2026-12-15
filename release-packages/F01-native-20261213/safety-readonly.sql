begin read only;
set local statement_timeout = '15s';
select jsonb_build_object(
 'readOnly',current_setting('transaction_read_only'),
 'functions',(select jsonb_agg(jsonb_build_object('name',p.proname,'definition',pg_get_functiondef(p.oid))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('voiceup_p0_universal_identity_guard_v1','voiceup_enqueue_campaign_lifecycle_v1','voiceup_governance_effective_value')),
 'objects',(select jsonb_agg(jsonb_build_object('name',name,'exists',to_regclass(name) is not null)) from unnest(array['public.voiceup_accounts','public.voiceup_account_identifiers','public.voiceup_governance_config_keys','public.voiceup_governance_config_values','public.voiceup_notification_outbox','public.voiceup_notification_baselines']) x(name)),
 'assignmentColumns',(select jsonb_agg(column_name) from information_schema.columns where table_schema='public' and table_name='workspace_resource_members'),
 'deletionTriggers',(select jsonb_agg(jsonb_build_object('table',tgrelid::regclass::text,'definition',pg_get_triggerdef(oid))) from pg_trigger where not tgisinternal and tgrelid in (to_regclass('public.voiceup_campaign_identity_registry'),to_regclass('public.voiceup_campaign_configuration_history')))
) as f01_safety;
rollback;
