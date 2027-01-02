-- Signatures of a campaign by Assembly constituency and by block, so that letters to representatives can name what is theirs. Forward only;
-- adds one function to 20270102100000 and changes no record.
--   * Counts only. No name, no contact, and no place with fewer than ten signatures.
--   * A constituency is counted only where the supporter's own record names their representative. A block is handed out as a block: which
--     constituency it lies in is settled by the official extents or stays open. Nothing is derived from a position.
--   * Letters of single supporters are counted as well. Their recorded consent says that they hand the letter in themselves.
begin;

create or replace function public.voiceup_authority_signature_places(p_workspace_id text, p_campaign_id text, p_application text default 'voiceup')
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v jsonb;
begin
  perform public.voiceup_authority_communication_role(p_application, p_workspace_id, p_campaign_id);
  with s as (
    select case when value->>'selectedAuthorityId' ~ '^electoral-[a-z]{2}-ac-[0-9]{3}$' then value->>'selectedAuthorityId' end seat, nullif(btrim(value->>'district'), '') district, nullif(btrim(value->>'block'), '') block
    from public.voiceup_workspaces w, jsonb_array_elements(case when jsonb_typeof(w.data->'signers') = 'array' then w.data->'signers' else '[]' end)
    where w.id = p_workspace_id and value->>'campaignId' = p_campaign_id and value->>'status' = 'verified'),
  seats as (select seat, count(*) n from s where seat is not null group by 1),
  blocks as (select district, block, count(*) n from s where seat is null and district is not null and block is not null group by 1, 2),
  letters as (select a.withdrawn_at, a.self_reported_submitted_at from public.voiceup_individual_appeals a join public.voiceup_account_supporter_links l on l.link_id = a.ownership_link_id
    where l.workspace_id = p_workspace_id and l.campaign_id = p_campaign_id)
  select jsonb_build_object(
    'seats', coalesce((select jsonb_agg(jsonb_build_object('authorityId', seat, 'count', n) order by n desc, seat) from seats where n >= 10), '[]'), 'seatsNotNamed', (select count(*) from seats where n < 10),
    'blocks', coalesce((select jsonb_agg(jsonb_build_object('district', district, 'block', block, 'count', n) order by n desc, district, block) from blocks where n >= 10), '[]'), 'blocksNotNamed', (select count(*) from blocks where n < 10),
    'withoutPlace', (select count(*) from s where seat is null and (district is null or block is null)),
    'individual', (select jsonb_build_object('agreed', count(*) filter (where withdrawn_at is null), 'handedIn', count(*) filter (where withdrawn_at is null and self_reported_submitted_at is not null)) from letters)) into v;
  return v;
end $$;

revoke all on function public.voiceup_authority_signature_places(text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.voiceup_authority_signature_places(text,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
