begin;
drop function if exists public.voiceup_list_appeal_documents(uuid);
drop function if exists public.voiceup_register_appeal_document(uuid, text, text, text, integer, text, boolean);
drop table if exists public.voiceup_individual_appeal_documents;
commit;
