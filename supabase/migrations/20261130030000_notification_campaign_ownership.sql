BEGIN;

ALTER TABLE public.voiceup_campaign_identity_registry
    ADD CONSTRAINT voiceup_campaign_registry_workspace_campaign_unique
    UNIQUE (workspace_id, campaign_id);

ALTER TABLE public.voiceup_campaign_notification_policies
    ADD CONSTRAINT voiceup_notification_policy_campaign_ownership_fk
    FOREIGN KEY (workspace_id, campaign_id)
    REFERENCES public.voiceup_campaign_identity_registry
        (workspace_id, campaign_id)
    ON DELETE RESTRICT;

ALTER TABLE public.voiceup_notification_outbox
    ADD CONSTRAINT voiceup_notification_outbox_campaign_ownership_fk
    FOREIGN KEY (workspace_id, campaign_id)
    REFERENCES public.voiceup_campaign_identity_registry
        (workspace_id, campaign_id)
    ON DELETE RESTRICT;

COMMIT;