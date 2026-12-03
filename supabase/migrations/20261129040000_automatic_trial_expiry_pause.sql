-- VoiceUp reusable trial expiry lifecycle.
-- Preserve campaign identities, supporters and configuration history.
-- Pause only Published campaigns belonging to expired Trial workspaces.

BEGIN;

CREATE OR REPLACE FUNCTION public.voiceup_pause_expired_trials_v1()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    w record;
    v_next jsonb;
    v_count integer;
    v_total integer := 0;
BEGIN
    FOR w IN
        SELECT id, data, updated_at
        FROM public.voiceup_workspaces
        WHERE data #>> '{organization,subscriptionStatus}' = 'Trial'
          AND data #>> '{organization,trialEndsAt}'
              ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND data #>> '{organization,trialEndsAt}'
              < to_char(
                  clock_timestamp() AT TIME ZONE 'UTC',
                  'YYYY-MM-DD'
              )
          AND EXISTS (
              SELECT 1
              FROM jsonb_array_elements(data->'campaigns') c
              WHERE c->>'status' = 'Published'
          )
        ORDER BY id
        FOR UPDATE SKIP LOCKED
    LOOP
        SELECT count(*)::integer
        INTO v_count
        FROM jsonb_array_elements(w.data->'campaigns') c
        WHERE c->>'status' = 'Published';

        SELECT jsonb_set(
            w.data,
            '{campaigns}',
            jsonb_agg(
                CASE
                    WHEN c->>'status' = 'Published'
                    THEN jsonb_set(c, '{status}', '"Paused"')
                    ELSE c
                END ORDER BY ord
            )
        )
        INTO v_next
        FROM jsonb_array_elements(w.data->'campaigns')
            WITH ORDINALITY AS x(c, ord);

        PERFORM public.voiceup_commit_workspace_state_v2(
            w.id,
            w.updated_at,
            w.data,
            v_next,
            '[]'::jsonb,
            false,
            NULL,
            'subscription_trial_expired'
        );

        v_total := v_total + v_count;
    END LOOP;

    RETURN v_total;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.voiceup_pause_expired_trials_v1()
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.voiceup_pause_expired_trials_v1()
    TO service_role;

SELECT cron.schedule(
    'voiceup-expired-trial-pause-v1',
    '* * * * *',
    'SELECT public.voiceup_pause_expired_trials_v1();'
);

COMMIT;