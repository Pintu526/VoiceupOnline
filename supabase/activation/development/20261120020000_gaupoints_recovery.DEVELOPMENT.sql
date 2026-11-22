-- GauPoints P0: Development-only recovery scheduler.
-- REVIEW ONLY. Do not run until migration and worker deployment pass.
-- Development: ravweavcfrpiykfgtmbf
-- Production: prohibited.

begin;

do $preflight$
declare
  v_project text;
  v_secret text;
begin
  if to_regclass('public.voiceup_gp_award_queue') is null
     or to_regprocedure('public.voiceup_gp_process_award_queue(integer)') is null
     or to_regclass('vault.decrypted_secrets') is null
     or to_regclass('cron.job') is null
     or not exists (
       select 1 from pg_extension where extname = 'pg_net'
     )
  then
    raise exception 'gaupoints:recovery_scheduler_dependencies_missing';
  end if;

  select decrypted_secret into v_project
  from vault.decrypted_secrets
  where name = 'voiceup_development_project_ref'
  limit 1;

  if v_project is distinct from 'ravweavcfrpiykfgtmbf' then
    raise exception 'gaupoints:development_project_required';
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'voiceup_gaupoints_worker_secret'
  limit 1;

  if length(coalesce(v_secret,'')) < 32 then
    raise exception 'gaupoints:worker_secret_missing';
  end if;

  if exists (
    select 1 from cron.job
    where active
      and command ilike '%voiceup-gaupoints-recovery%'
      and jobname <> 'voiceup-development-gaupoints-recovery'
  ) then
    raise exception 'gaupoints:duplicate_scheduler';
  end if;
end
$preflight$;

select cron.schedule(
  'voiceup-development-gaupoints-recovery',
  '*/5 * * * *',
  $schedule$
    select net.http_post(
      url := 'https://ravweavcfrpiykfgtmbf.supabase.co/functions/v1/voiceup-gaupoints-recovery',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'voiceup_gaupoints_worker_secret'
          limit 1
        )
      ),
      body := '{"limit":50}'::jsonb,
      timeout_milliseconds := 15000
    );
  $schedule$
);

do $verification$
begin
  if (
    select count(*)
    from cron.job
    where jobname = 'voiceup-development-gaupoints-recovery'
      and active
      and schedule = '*/5 * * * *'
      and command like '%ravweavcfrpiykfgtmbf.supabase.co%'
      and command like '%voiceup_gaupoints_worker_secret%'
  ) <> 1 then
    raise exception 'gaupoints:scheduler_verification_failed';
  end if;
end
$verification$;

commit;