BEGIN;

CREATE OR REPLACE FUNCTION public.voiceup_save_notification_policy_v1(
    p_actor_user_id uuid,
    p_workspace_id text,
    p_campaign_id text,
    p_event_type text,
    p_channel text,
    p_enabled boolean,
    p_template_key text,
    p_configuration jsonb,
    p_expected_revision bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_platform boolean;
    v_role text;
    v_count bigint;
    v_result jsonb;
BEGIN
    IF p_actor_user_id IS NULL THEN
        RAISE EXCEPTION 'notification_authentication_required'
            USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.voiceup_campaign_identity_registry
        WHERE workspace_id = p_workspace_id
          AND campaign_id = p_campaign_id
    ) THEN
        RAISE EXCEPTION 'notification_access_denied'
            USING ERRCODE = '42501';
    END IF;

    SELECT (
        EXISTS (
            SELECT 1
            FROM public.voiceup_workspace_members
            WHERE user_id = p_actor_user_id
              AND role = 'platform_owner'
              AND active = true
        )
        OR EXISTS (
            SELECT 1
            FROM public.organization_members
            WHERE user_id = p_actor_user_id
              AND role = 'platform_owner'
        )
    ) INTO v_platform;

    IF NOT v_platform THEN
        SELECT count(*), min(role::text)
        INTO v_count, v_role
        FROM public.voiceup_workspace_members
        WHERE workspace_id = p_workspace_id
          AND user_id = p_actor_user_id
          AND active = true;

        IF v_count <> 1
           OR v_role NOT IN ('workspace_admin', 'campaign_admin')
        THEN
            RAISE EXCEPTION 'notification_access_denied'
                USING ERRCODE = '42501';
        END IF;

        IF v_role = 'campaign_admin' THEN
            SELECT count(*) INTO v_count
            FROM public.workspace_resource_members
            WHERE workspace_id = p_workspace_id
              AND user_id = p_actor_user_id
              AND application_key = 'voiceup'
              AND role = 'campaign_admin'
              AND resource_type = 'campaign'
              AND resource_id = p_campaign_id
              AND active = true;

            IF v_count <> 1 THEN
                RAISE EXCEPTION 'notification_access_denied'
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    IF p_event_type IS NULL
       OR p_event_type !~ '^[a-z][a-z0-9_.]{0,99}$'
       OR p_channel IS NULL
       OR p_channel NOT IN ('email', 'sms', 'whatsapp')
       OR p_enabled IS NULL
       OR p_configuration IS NULL
       OR jsonb_typeof(p_configuration) <> 'object'
       OR octet_length(p_configuration::text) > 16384
       OR p_expected_revision IS NULL
       OR p_expected_revision < 0
       OR (
           p_template_key IS NOT NULL
           AND p_template_key !~ '^[a-z][a-z0-9_]{0,99}$'
       )
       OR (
           p_enabled = true
           AND p_template_key IS NULL
       )
    THEN
        RAISE EXCEPTION 'notification_invalid_policy'
            USING ERRCODE = '22023';
    END IF;

    IF p_expected_revision = 0 THEN
        INSERT INTO public.voiceup_campaign_notification_policies AS p (
            workspace_id,
            campaign_id,
            event_type,
            channel,
            enabled,
            template_key,
            configuration,
            revision,
            updated_by
        )
        VALUES (
            p_workspace_id,
            p_campaign_id,
            p_event_type,
            p_channel,
            p_enabled,
            p_template_key,
            p_configuration,
            1,
            p_actor_user_id
        )
        ON CONFLICT (
            workspace_id, campaign_id, event_type, channel
        ) DO NOTHING
        RETURNING to_jsonb(p) INTO v_result;
    ELSE
        UPDATE public.voiceup_campaign_notification_policies AS p
        SET enabled = p_enabled,
            template_key = p_template_key,
            configuration = p_configuration,
            revision = p.revision + 1,
            updated_by = p_actor_user_id,
            updated_at = now()
        WHERE p.workspace_id = p_workspace_id
          AND p.campaign_id = p_campaign_id
          AND p.event_type = p_event_type
          AND p.channel = p_channel
          AND p.revision = p_expected_revision
        RETURNING to_jsonb(p) INTO v_result;
    END IF;

    IF v_result IS NULL THEN
        RAISE EXCEPTION 'notification_policy_revision_conflict'
            USING ERRCODE = '40001';
    END IF;

    RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.voiceup_save_notification_policy_v1(
        uuid, text, text, text, text,
        boolean, text, jsonb, bigint
    )
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.voiceup_save_notification_policy_v1(
        uuid, text, text, text, text,
        boolean, text, jsonb, bigint
    )
TO service_role;

COMMIT;