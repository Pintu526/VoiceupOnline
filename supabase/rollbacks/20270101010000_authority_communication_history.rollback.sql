-- Rollback for 20270101010000_authority_communication_history.sql. The screens say that the history is not available and go on without it.
-- Records are evidence: tables that hold any stay, closed to every browser role, and the migration takes them up again. Empty tables go.
begin;
drop function if exists public.voiceup_manage_authority_communication(text,text,text,uuid,integer,uuid,jsonb,text), public.voiceup_list_authority_communications(text,text,jsonb,text),
  public.voiceup_get_authority_communication(text,text,uuid,text), public.voiceup_import_authority_communications(text,text,jsonb,text),
  public.voiceup_record_authority_delivery(uuid,text,text,text,text,text), public.voiceup_authority_communication_json(public.voiceup_authority_communications,boolean),
  public.voiceup_authority_communication_office(jsonb,text), public.voiceup_authority_communication_office_json(jsonb),
  public.voiceup_authority_communication_contact_state(jsonb,text,text), public.voiceup_authority_communication_role(text,text,text);
do $$ begin
  if exists (select 1 from public.voiceup_authority_communications) or exists (select 1 from public.voiceup_authority_communication_events) then
    raise notice 'The communication history holds records. Its tables stay, without access.';
  else
    drop table public.voiceup_authority_communication_events; drop table public.voiceup_authority_communications;
    drop function public.voiceup_authority_communication_guard();
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
