-- Rollback for 20270102120000_fc_paper_place_fields.sql: the approval writes what it wrote before. Supporters approved meanwhile keep their block and Panchayat.
begin;
do $paper_place$
declare
  f regprocedure := 'public.voiceup_fc_approve_row_v1(text,text,uuid,bigint,jsonb,jsonb)'::regprocedure; source_sql text := pg_get_functiondef(f);
  addition constant text := $new$    'block', left(btrim(coalesce(v_fields ->> 'block', '')), 160),
    'panchayat', left(btrim(coalesce(v_fields ->> 'panchayat', '')), 160),
    'languagePreference', case when v_fields ->> 'languagePreference' in ('en', 'hi', 'or') then v_fields ->> 'languagePreference' else '' end,
$new$;
begin
  if strpos(source_sql, addition) > 0 then execute replace(source_sql, addition, ''); end if;
end $paper_place$;
notify pgrst, 'reload schema';
commit;
