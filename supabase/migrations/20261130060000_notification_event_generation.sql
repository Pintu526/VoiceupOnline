BEGIN;
-- Capture the first workspace state per transaction, then compare with final state.
CREATE TABLE public.voiceup_notification_tx_baseline (
  transaction_id bigint NOT NULL,
  workspace_id text NOT NULL,
  campaigns jsonb NOT NULL,
  PRIMARY KEY(transaction_id,workspace_id)
);
ALTER TABLE public.voiceup_notification_tx_baseline ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.voiceup_notification_tx_baseline FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.voiceup_capture_notification_baseline_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO public.voiceup_notification_tx_baseline(transaction_id,workspace_id,campaigns)
  VALUES(txid_current(),NEW.id,CASE WHEN TG_OP='INSERT' THEN '[]'::jsonb ELSE COALESCE(OLD.data->'campaigns','[]'::jsonb) END)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.voiceup_capture_notification_baseline_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER voiceup_notification_capture_baseline_v1 AFTER INSERT OR UPDATE OF data ON public.voiceup_workspaces FOR EACH ROW EXECUTE FUNCTION public.voiceup_capture_notification_baseline_v1();
CREATE FUNCTION public.voiceup_enqueue_campaign_lifecycle_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb; prior text; event_name text; event_identity text; baseline jsonb; final_data jsonb;
BEGIN
  DELETE FROM public.voiceup_notification_tx_baseline WHERE transaction_id=txid_current() AND workspace_id=NEW.id RETURNING campaigns INTO baseline;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT data INTO STRICT final_data FROM public.voiceup_workspaces WHERE id=NEW.id;
  FOR c IN SELECT value FROM jsonb_array_elements(COALESCE(final_data->'campaigns','[]'::jsonb)) LOOP
    prior := NULL;
    SELECT x->>'status' INTO prior FROM jsonb_array_elements(baseline) x WHERE x->>'id'=c->>'id';
    IF prior IS NOT DISTINCT FROM c->>'status' THEN CONTINUE; END IF;
    event_name := CASE WHEN c->>'status'='Published' AND prior='Paused' THEN 'campaign.resumed'
      WHEN c->>'status'='Published' THEN 'campaign.published'
      WHEN c->>'status'='Paused' AND prior='Published' THEN 'campaign.paused'
      WHEN c->>'status'='Closed' AND prior IS NOT NULL THEN 'campaign.closed' END;
    IF event_name IS NULL THEN CONTINUE; END IF;
    event_identity := gen_random_uuid()::text;
    INSERT INTO public.voiceup_notification_outbox(workspace_id,campaign_id,application_key,event_type,event_key,channel,recipient_user_id,template_key,locale,payload)
    SELECT DISTINCT NEW.id,c->>'id','voiceup',event_name,event_identity,'email',m.user_id,p.template_key,'en','{}'::jsonb
    FROM public.voiceup_campaign_notification_policies p
    JOIN public.voiceup_workspace_members m ON m.workspace_id=p.workspace_id AND m.active
    JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL
    WHERE p.workspace_id=NEW.id AND p.campaign_id=c->>'id' AND p.event_type=event_name AND p.channel='email' AND p.enabled
      AND p.template_key=replace(event_name,'.','_')||'_v1'
      AND (m.role='workspace_admin' OR (m.role='campaign_admin' AND EXISTS(SELECT 1 FROM public.workspace_resource_members r WHERE r.workspace_id=NEW.id AND r.user_id=m.user_id AND r.application_key='voiceup' AND r.resource_type='campaign' AND r.resource_id=c->>'id' AND r.role='campaign_admin' AND r.active)))
    ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.voiceup_enqueue_campaign_lifecycle_v1() FROM PUBLIC,anon,authenticated;
CREATE CONSTRAINT TRIGGER voiceup_notification_campaign_lifecycle_v1 AFTER INSERT OR UPDATE OF data ON public.voiceup_workspaces DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.voiceup_enqueue_campaign_lifecycle_v1();
CREATE FUNCTION public.voiceup_enqueue_expired_trial_notifications_v1()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n integer;
BEGIN
  INSERT INTO public.voiceup_notification_outbox(workspace_id,application_key,event_type,event_key,channel,recipient_user_id,template_key,locale,payload)
  SELECT DISTINCT w.id,'voiceup','subscription.trial_expired','trial-expired:'||(w.data#>>'{organization,trialEndsAt}'),'email',m.user_id,'subscription_trial_expired_v1','en','{}'::jsonb
  FROM public.voiceup_workspaces w JOIN public.voiceup_workspace_members m ON m.workspace_id=w.id AND m.active AND m.role='workspace_admin'
  JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL
  WHERE w.data#>>'{organization,subscriptionStatus}'='Trial' AND w.data#>>'{organization,trialEndsAt}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    AND w.data#>>'{organization,trialEndsAt}' < to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END; $$;
REVOKE ALL ON FUNCTION public.voiceup_enqueue_expired_trial_notifications_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_enqueue_expired_trial_notifications_v1() TO service_role;
-- No scheduler changes or backfill until delivery acceptance.
COMMIT;
