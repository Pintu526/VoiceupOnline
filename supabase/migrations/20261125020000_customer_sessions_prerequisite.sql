BEGIN;

CREATE TABLE public.voiceup_customer_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id text NOT NULL
        REFERENCES public.voiceup_workspaces(id)
        ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE
        CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    mobile_hash text NOT NULL
        CHECK (mobile_hash ~ '^[0-9a-f]{64}$'),
    role text NOT NULL
        CHECK (role = 'organization_admin'),
    campaign_id text NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.voiceup_customer_sessions
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.voiceup_customer_sessions
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.voiceup_customer_sessions
    TO service_role;

CREATE INDEX voiceup_customer_sessions_workspace_idx
    ON public.voiceup_customer_sessions(workspace_id);

NOTIFY pgrst, 'reload schema';

COMMIT;
