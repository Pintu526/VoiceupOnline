BEGIN;

CREATE TABLE public.voiceup_notification_outbox (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id text NOT NULL
        REFERENCES public.voiceup_workspaces(id)
        ON DELETE RESTRICT,

    application_key text NOT NULL,
    event_type text NOT NULL,
    event_key text NOT NULL,

    channel text NOT NULL
        CHECK (channel IN ('email', 'sms', 'whatsapp')),

    recipient_user_id uuid NOT NULL,

    template_key text NOT NULL,

    locale text NOT NULL DEFAULT 'en'
        CHECK (locale IN ('en', 'hi', 'or')),

    payload jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(payload) = 'object'),

    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'processing',
            'retry',
            'sent',
            'failed',
            'cancelled'
        )),

    attempt_count integer NOT NULL DEFAULT 0
        CHECK (attempt_count BETWEEN 0 AND 5),

    next_attempt_at timestamptz NOT NULL DEFAULT now(),

    processing_started_at timestamptz,
    lease_token uuid,
    lease_expires_at timestamptz,

    sent_at timestamptz,
    provider_message_id text,
    last_failure_code text,

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT voiceup_notification_event_unique
        UNIQUE (
            workspace_id,
            application_key,
            event_type,
            event_key,
            channel,
            recipient_user_id
        ),

    CONSTRAINT voiceup_notification_lease_valid
        CHECK (
            (
                status = 'processing'
                AND lease_token IS NOT NULL
                AND lease_expires_at IS NOT NULL
                AND processing_started_at IS NOT NULL
            )
            OR
            (
                status <> 'processing'
                AND lease_token IS NULL
                AND lease_expires_at IS NULL
            )
        )
);

CREATE INDEX voiceup_notification_outbox_due_idx
ON public.voiceup_notification_outbox (
    next_attempt_at,
    created_at
)
WHERE status IN ('pending', 'retry');

CREATE INDEX voiceup_notification_outbox_lease_idx
ON public.voiceup_notification_outbox (
    lease_expires_at
)
WHERE status = 'processing';

ALTER TABLE public.voiceup_notification_outbox
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.voiceup_notification_outbox
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE
ON TABLE public.voiceup_notification_outbox
TO service_role;

COMMIT;