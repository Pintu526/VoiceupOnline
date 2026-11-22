\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.voiceup_workspaces(id,data) VALUES ('gp_p0_fixture','{}'::jsonb);
INSERT INTO public.voiceup_gp_campaign_configuration(workspace_id,campaign_id,verified_signing_points,verified_registration_referral_points,branch_factor,maximum_round,round_contribution_percentage) VALUES ('gp_p0_fixture','gp_p0_campaign',750,300,2,2,50);
UPDATE public.voiceup_gp_campaign_configuration SET enabled=true WHERE workspace_id='gp_p0_fixture' AND campaign_id='gp_p0_campaign';
COMMIT;
