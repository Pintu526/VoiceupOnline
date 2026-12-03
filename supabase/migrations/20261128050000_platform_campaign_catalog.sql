CREATE OR REPLACE FUNCTION public.voiceup_platform_campaign_catalog_v1()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
DECLARE
    v_actor_id uuid := auth.uid();
    v_catalog jsonb;
BEGIN
    IF v_actor_id IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = '28000',
            MESSAGE = 'voiceup:authentication_required';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM auth.users u
        WHERE u.id = v_actor_id
          AND u.deleted_at IS NULL
          AND u.email_confirmed_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = '28000',
            MESSAGE = 'voiceup:verified_identity_required';
    END IF;

    IF NOT (
        EXISTS (
            SELECT 1
            FROM public.organization_members m
            WHERE m.user_id = v_actor_id
              AND m.role = 'platform_owner'
        )
        OR EXISTS (
            SELECT 1
            FROM public.voiceup_workspace_members m
            WHERE m.user_id = v_actor_id
              AND m.role = 'platform_owner'
              AND m.active IS TRUE
        )
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'voiceup:platform_owner_required';
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'workspaceId', w.id,
                'workspaceName', COALESCE(
                    NULLIF(w.data #>> '{organization,name}', ''),
                    NULLIF(w.data ->> 'organizationName', ''),
                    w.id
                ),
                'campaignId', c.item ->> 'id',
                'campaignTitle', c.item ->> 'title',
                'campaignSlug', c.item ->> 'slug',
                'campaignStatus', c.item ->> 'status'
            )
            ORDER BY w.id, c.item ->> 'title'
        ),
        '[]'::jsonb
    )
    INTO v_catalog
    FROM public.voiceup_workspaces w
    CROSS JOIN LATERAL jsonb_array_elements(
        COALESCE(w.data -> 'campaigns', '[]'::jsonb)
    ) AS c(item);

    RETURN jsonb_build_object(
        'schemaVersion', 1,
        'campaignCount', jsonb_array_length(v_catalog),
        'campaigns', v_catalog
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.voiceup_platform_campaign_catalog_v1()
FROM PUBLIC, anon, service_role, authenticated;

GRANT EXECUTE ON FUNCTION public.voiceup_platform_campaign_catalog_v1()
TO authenticated;

COMMENT ON FUNCTION public.voiceup_platform_campaign_catalog_v1()
IS 'Read-only cross-workspace campaign catalog for verified platform owners. Does not grant workspace editing access.';

NOTIFY pgrst, 'reload schema';
