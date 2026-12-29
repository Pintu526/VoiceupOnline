-- Executable rollback for 20261228010000_cp2_secondary_cc_authorities.sql
-- Restores the exact pre-migration function names and verified Dev ACLs:
--   voiceup_cp2_extended_configuration_keys()                     -> PUBLIC/anon/authenticated/service_role EXECUTE (immutable helper)
--   voiceup_campaign_studio_validate_configuration(jsonb)         -> PUBLIC/anon/authenticated/service_role EXECUTE (immutable helper)
--   voiceup_cp2_validate_extended_scope(text, text, jsonb)        -> service_role only (SECURITY DEFINER)
begin;

drop function if exists public.voiceup_cp2_validate_extended_scope(text, text, jsonb);
drop function if exists public.voiceup_campaign_studio_validate_configuration(jsonb);
drop function if exists public.voiceup_cp2_extended_configuration_keys();

alter function public.voiceup_cp2_extended_configuration_keys_v4() rename to voiceup_cp2_extended_configuration_keys;
alter function public.voiceup_campaign_studio_validate_configuration_v4(jsonb) rename to voiceup_campaign_studio_validate_configuration;
alter function public.voiceup_cp2_validate_extended_scope_v4(text, text, jsonb) rename to voiceup_cp2_validate_extended_scope;

revoke all on function public.voiceup_cp2_validate_extended_scope(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.voiceup_cp2_validate_extended_scope(text, text, jsonb) to service_role;

grant execute on function public.voiceup_cp2_extended_configuration_keys() to public, anon, authenticated, service_role;
grant execute on function public.voiceup_campaign_studio_validate_configuration(jsonb) to public, anon, authenticated, service_role;

commit;
