-- A paper sheet can name the block, the Gram Panchayat and the language a supporter wants. The review keeps them with the row; this hands
-- them on when the row is approved, under the names that the participant's profile (20261216040000) and the constituency lookup read already.
-- Only the one place of voiceup_fc_approve_row_v1 that writes the supporter is extended. Who may approve, duplicates, consent and contact
-- rules stay word for word. Earlier supporters are not changed.
begin;
do $paper_place$
declare
  f regprocedure := 'public.voiceup_fc_approve_row_v1(text,text,uuid,bigint,jsonb,jsonb)'::regprocedure; source_sql text := pg_get_functiondef(f);
  marker constant text := $old$    'sourceType', 'paper_field_collection',$old$;
  addition constant text := $new$    'block', left(btrim(coalesce(v_fields ->> 'block', '')), 160),
    'panchayat', left(btrim(coalesce(v_fields ->> 'panchayat', '')), 160),
    'languagePreference', case when v_fields ->> 'languagePreference' in ('en', 'hi', 'or') then v_fields ->> 'languagePreference' else '' end,
$new$;
begin
  if strpos(source_sql, addition) = 0 then
    if cardinality(string_to_array(source_sql, marker)) <> 2 or strpos(source_sql, '''panchayat''') > 0 then raise exception 'voiceup_fc_approve_row_v1 is not the expected version'; end if;
    execute replace(source_sql, marker, addition || marker);
  end if;
  if has_function_privilege('anon', f, 'execute') then raise exception 'voiceup_fc_approve_row_v1 is open to visitors'; end if;
end $paper_place$;
notify pgrst, 'reload schema';
commit;
