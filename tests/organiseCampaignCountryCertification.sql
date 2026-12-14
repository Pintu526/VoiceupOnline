-- Run after both the existing Organise migrations and the forward country guard.
-- Uses only read-only assertions. Full RPC/role fixture certification is separate.
begin read only;
do $$
begin
  if not public.voiceup_organise_country_matches('India', array['India','Odisha'])
     or not public.voiceup_organise_country_matches('India', array['IN','Odisha'])
     or not public.voiceup_organise_country_matches('Nepal', array['Nepal','Bagmati'])
     or public.voiceup_organise_country_matches('Nepal', array['IN','Bagmati'])
     or public.voiceup_organise_country_matches('India', array['Nepal','Odisha'])
     or public.voiceup_organise_country_matches(null, array['IN'])
     or public.voiceup_organise_country_matches('India', array[null::text,'Odisha'])
     or public.voiceup_organise_country_matches('India', array[]::text[])
     or public.voiceup_organise_country_matches('India', '[0:1]={India,Odisha}'::text[]) then
    raise exception 'Organise country boundary assertion failed';
  end if;
  if has_function_privilege('authenticated', 'public.voiceup_enforce_organise_campaign_country()', 'EXECUTE')
     or has_function_privilege('anon', 'public.voiceup_enforce_organise_campaign_country()', 'EXECUTE') then
    raise exception 'Organise country trigger must not be executable by clients';
  end if;
  if (select count(*) from pg_trigger where not tgisinternal and tgenabled in ('O','A')
      and tgfoid='public.voiceup_enforce_organise_campaign_country()'::regprocedure) <> 4 then
    raise exception 'Organise country write boundaries are incomplete';
  end if;
end;
$$;
rollback;
