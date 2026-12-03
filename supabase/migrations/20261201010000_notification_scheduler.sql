BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM cron.job
        WHERE jobname IN (
            'voiceup-notification-worker-v1',
            'voiceup-notification-expiry-events-v1'
        )
    ) THEN
        RAISE EXCEPTION 'Notification scheduler already exists';
    END IF;
END;
$$;

SELECT cron.schedule(
    'voiceup-notification-expiry-events-v1',
    '*/5 * * * *',
    $job$
    SELECT public.voiceup_enqueue_expired_trial_notifications_v1();
    $job$
);

SELECT cron.schedule(
    'voiceup-notification-worker-v1',
    '* * * * *',
    $job$
    SELECT net.http_post(
        url := 'https://ravweavcfrpiykfgtmbf.supabase.co/functions/v1/voiceup-notification-worker',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (
                SELECT decrypted_secret
                FROM vault.decrypted_secrets
                WHERE name = 'voiceup_notification_worker_secret'
            )
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 30000
    );
    $job$
);

COMMIT;