BEGIN;

CREATE OR REPLACE FUNCTION public.voiceup_can_manage_campaign_media(
    target_workspace_id text,
    target_campaign_id text,
    target_campaign_slug text,
    target_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
    SELECT COALESCE(
        target_user_id IS NOT NULL
        AND target_user_id = auth.uid()
        AND EXISTS (
            SELECT 1
            FROM public.voiceup_workspaces w
            CROSS JOIN LATERAL jsonb_array_elements(
                CASE
                    WHEN jsonb_typeof(w.data -> 'campaigns') = 'array'
                    THEN w.data -> 'campaigns'
                    ELSE '[]'::jsonb
                END
            ) c
            WHERE w.id = target_workspace_id
              AND c ->> 'id' = target_campaign_id
              AND lower(btrim(c ->> 'slug'))
                  = lower(btrim(target_campaign_slug))
        )
        AND CASE public.voiceup_cp2_campaign_role(
            target_workspace_id,
            target_campaign_id
        )
            WHEN 'workspace_admin' THEN true
            WHEN 'platform_owner' THEN true
            WHEN 'campaign_admin' THEN
                public.voiceup_is_exact_campaign_admin(
                    target_workspace_id,
                    target_campaign_id,
                    target_campaign_slug,
                    target_user_id
                )
            ELSE false
        END,
        false
    );
$function$;

REVOKE ALL ON FUNCTION
public.voiceup_can_manage_campaign_media(
    text,text,text,uuid
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
public.voiceup_can_manage_campaign_media(
    text,text,text,uuid
) TO authenticated, service_role;

DO $migration$
DECLARE
    f record;
    original_definition text;
    updated_definition text;
    changed_count integer := 0;
BEGIN
    FOR f IN
        SELECT p.oid, p.proname
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'voiceup_read_campaign_certificate_settings',
            'voiceup_save_campaign_certificate_settings',
            'voiceup_record_certificate_artwork_upload',
            'voiceup_revoke_participation_certificate',
            'voiceup_moderate_supporter_media'
          )
    LOOP
        original_definition := pg_get_functiondef(f.oid);

        IF (
            length(original_definition) -
            length(replace(
                original_definition,
                'public.voiceup_is_exact_campaign_admin(',
                ''
            ))
        ) <> length('public.voiceup_is_exact_campaign_admin(')
        THEN
            RAISE EXCEPTION
                'Unexpected authorization contract: %',
                f.proname;
        END IF;

        updated_definition := replace(
            original_definition,
            'public.voiceup_is_exact_campaign_admin(',
            'public.voiceup_can_manage_campaign_media('
        );

        EXECUTE updated_definition;
        changed_count := changed_count + 1;
    END LOOP;

    IF changed_count <> 5 THEN
        RAISE EXCEPTION
            'Expected 5 affected functions, found %',
            changed_count;
    END IF;

    IF public.voiceup_can_manage_campaign_media(
        'invalid-workspace',
        'invalid-campaign',
        'invalid-slug',
        NULL
    ) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Authorization negative check failed';
    END IF;
END;
$migration$;

NOTIFY pgrst, 'reload schema';

COMMIT;