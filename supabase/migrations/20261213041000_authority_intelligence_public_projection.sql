-- Apply before enabling writes of Authority Master research metadata.
-- Protect every writer into the existing public campaign index.
begin;

create function public.voiceup_strip_authority_research_from_public_index()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  select coalesce(jsonb_agg(
    case when jsonb_typeof(item.value) = 'object' then item.value - 'intelligence' else item.value end
    order by item.ordinality
  ), '[]'::jsonb) into new.authorities
  from jsonb_array_elements(coalesce(nullif(new.authorities,'null'::jsonb),'[]'::jsonb))
    with ordinality item(value, ordinality);
  return new;
end;
$$;

revoke all on function public.voiceup_strip_authority_research_from_public_index() from public,anon,authenticated;

create trigger voiceup_strip_authority_research_from_public_index
  before insert or update of authorities on public.voiceup_public_campaign_index
  for each row execute function public.voiceup_strip_authority_research_from_public_index();

create function public.voiceup_authority_research_writes_supported()
returns boolean language sql stable set search_path=pg_catalog as $$
  select exists (
    select 1 from pg_trigger
    where tgrelid='public.voiceup_public_campaign_index'::regclass
      and tgname='voiceup_strip_authority_research_from_public_index'
      and tgfoid='public.voiceup_strip_authority_research_from_public_index()'::regprocedure
      and tgenabled in ('O','A')
  )
$$;
revoke all on function public.voiceup_authority_research_writes_supported() from public,anon;
grant execute on function public.voiceup_authority_research_writes_supported() to authenticated;

commit;
