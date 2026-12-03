BEGIN;

ALTER TABLE public.voiceup_notification_outbox
    ADD COLUMN campaign_id text;

ALTER TABLE public.voiceup_notification_outbox
    ADD CONSTRAINT voiceup_notification_campaign_id_valid
    CHECK (
        campaign_id IS NULL
        OR (
            campaign_id = btrim(campaign_id)
            AND length(campaign_id) > 0
        )
    );

ALTER TABLE public.voiceup_notification_outbox
    DROP CONSTRAINT voiceup_notification_event_unique;

CREATE UNIQUE INDEX voiceup_notification_workspace_event_unique
    ON public.voiceup_notification_outbox (
        workspace_id,
        application_key,
        event_type,
        event_key,
        channel,
        recipient_user_id
    )
    WHERE campaign_id IS NULL;

CREATE UNIQUE INDEX voiceup_notification_campaign_event_unique
    ON public.voiceup_notification_outbox (
        workspace_id,
        application_key,
        campaign_id,
        event_type,
        event_key,
        channel,
        recipient_user_id
    )
    WHERE campaign_id IS NOT NULL;

CREATE TABLE public.voiceup_campaign_notification_policies (
    workspace_id text NOT NULL
        REFERENCES public.voiceup_workspaces(id)
        ON DELETE RESTRICT,
    campaign_id text NOT NULL
        CHECK (
            campaign_id = btrim(campaign_id)
            AND length(campaign_id) > 0
        ),
    event_type text NOT NULL
        CHECK (length(btrim(event_type)) > 0),
    channel text NOT NULL
        CHECK (channel IN ('email', 'sms', 'whatsapp')),
    enabled boolean NOT NULL DEFAULT false,
    template_key text,
    configuration jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(configuration) = 'object'),
    revision bigint NOT NULL DEFAULT 1
        CHECK (revision > 0),
    updated_by uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (
        workspace_id,
        campaign_id,
        event_type,
        channel
    )
);

ALTER TABLE public.voiceup_campaign_notification_policies
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.voiceup_campaign_notification_policies
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE
    ON public.voiceup_campaign_notification_policies
    TO service_role;

COMMIT;