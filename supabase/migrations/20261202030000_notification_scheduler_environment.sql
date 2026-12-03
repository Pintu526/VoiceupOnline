BEGIN;

DO $migration$
DECLARE
    worker_job_id bigint;
    endpoint_count integer;
    endpoint_value text;
    secret_count integer;
BEGIN
    SELECT count(*), min(decrypted_secret)
    INTO endpoint_count, endpoint_value
    FROM vault.decrypted_secrets
    WHERE name = 'voiceup_notification_worker_url';

    IF endpoint_count <> 1
       OR endpoint_value IS NULL
       OR endpoint_value !~ '^https://[a-z0-9]{20}[.]supabase[.]co/functions/v1/voiceup-notification-worker$'
    THEN
        RAISE EXCEPTION 'Invalid notification worker endpoint configuration';
    END IF;

    SELECT count(*) INTO secret_count
    FROM vault.decrypted_secrets
    WHERE name = 'voiceup_notification_worker_secret'
      AND nullif(btrim(decrypted_secret), '') IS NOT NULL;

    IF secret_count <> 1 THEN
        RAISE EXCEPTION 'Invalid notification worker authentication configuration';
    END IF;

    IF (
        SELECT count(*) FROM cron.job
        WHERE jobname = 'voiceup-notification-worker-v1'
    ) <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one notification worker job';
    END IF;

    SELECT jobid INTO worker_job_id
    FROM cron.job
    WHERE jobname = 'voiceup-notification-worker-v1';

    PERFORM cron.alter_job(
        job_id := worker_job_id,
        command := $job$
        SELECT net.http_post(
            url := endpoint.decrypted_secret,
            headers := jsonb_build_object(
                'Content-Type', 'application/json',
                'Authorization', 'Bearer ' || credential.decrypted_secret
            ),
            body := '{}'::jsonb,
            timeout_milliseconds := 30000
        )
        FROM vault.decrypted_secrets endpoint
        CROSS JOIN vault.decrypted_secrets credential
        WHERE endpoint.name = 'voiceup_notification_worker_url'
          AND credential.name = 'voiceup_notification_worker_secret'
          AND endpoint.decrypted_secret ~ '^https://[a-z0-9]{20}[.]supabase[.]co/functions/v1/voiceup-notification-worker$'
          AND nullif(btrim(credential.decrypted_secret), '') IS NOT NULL
          AND (
              SELECT count(*) FROM vault.decrypted_secrets
              WHERE name = 'voiceup_notification_worker_url'
          ) = 1
          AND (
              SELECT count(*) FROM vault.decrypted_secrets
              WHERE name = 'voiceup_notification_worker_secret'
          ) = 1;
        $job$
    );
END;
$migration$;

COMMIT;
