-- Extend only the already-authorized signer projection. No historical backfill.
do $owner_recipient$
declare
  reader regprocedure := 'public.voiceup_read_owned_supporter_dashboard(uuid)'::regprocedure;
  source_sql text := pg_get_functiondef(reader);
  marker constant text := $old$'status', coalesce(v_signer ->> 'status', ''),$old$;
  projection constant text := $new$'selectedAuthorityId', coalesce(v_signer ->> 'selectedAuthorityId', ''),$new$;
begin
  if strpos(source_sql, projection) = 0 then
    if cardinality(string_to_array(source_sql, marker)) <> 2
       or strpos(source_sql, 'selectedAuthorityId') > 0 then
      raise exception 'Unexpected owner dashboard projection';
    end if;
    execute replace(source_sql, marker, marker || E'\n      ' || projection);
  end if;
  if has_function_privilege('anon', reader, 'execute')
      or not has_function_privilege('authenticated', reader, 'execute') then
    raise exception 'Invalid owner dashboard ACL';
  end if;
end;
$owner_recipient$;
