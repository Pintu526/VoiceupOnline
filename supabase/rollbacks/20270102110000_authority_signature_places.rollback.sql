-- Rollback for 20270102110000_authority_signature_places.sql. The function keeps nothing, so nothing is lost. Run it before the rollback of 20270102100000.
begin;
drop function if exists public.voiceup_authority_signature_places(text,text,text);
notify pgrst, 'reload schema';
commit;
