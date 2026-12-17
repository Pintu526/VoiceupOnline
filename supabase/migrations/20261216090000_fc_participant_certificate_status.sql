-- Field Collection: honest certificate status for an activated paper participant.
-- READ-ONLY. It never issues a certificate, never writes, and never invents eligibility: each flag is read from the
-- existing records. Issuance itself belongs to the shared certificate module (see docs/FC-SHARED-DEPENDENCIES.md).
create or replace function public.voiceup_get_my_paper_certificate_status_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_items jsonb;
begin
  if v_actor is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;
  select coalesce(jsonb_agg(item order by workspace_id, campaign_id), '[]'::jsonb) into v_items
  from (
    select l.workspace_id, l.campaign_id, jsonb_build_object(
      'workspaceId', l.workspace_id,
      'campaignId', l.campaign_id,
      -- approved paper record that this account owns through a verified link
      'paperParticipationLinked', true,
      -- the claim function flips a paper supporter from pending to verified only on verified-identifier activation
      'participationVerified', coalesce(ss.supporter_payload ->> 'status', '') = 'verified',
      'activatedAt', ss.supporter_payload ->> 'activatedAt',
      'certificatesConfigured', coalesce(cs.certificates_enabled and cs.artwork_url is not null, false),
      'certificateIssued', pc.certificate_id is not null and pc.status = 'valid',
      'certificateRevoked', pc.status = 'revoked',
      'certificateId', case when pc.status = 'valid' then pc.certificate_id end,
      'state', case
        when pc.status = 'valid' then 'issued'
        when pc.status = 'revoked' then 'revoked'
        when coalesce(ss.supporter_payload ->> 'status', '') <> 'verified' then 'participation_not_verified'
        when not coalesce(cs.certificates_enabled and cs.artwork_url is not null, false) then 'campaign_certificates_not_enabled'
        else 'participation_verified_certificate_not_issued'
      end
    ) as item
    from public.voiceup_account_supporter_links l
    join public.voiceup_accounts a on a.account_id = l.account_id and a.auth_user_id = v_actor and a.status = 'active'
    join public.voiceup_scan_supporters ss on ss.supporter_id = l.supporter_id and ss.workspace_id = l.workspace_id and ss.campaign_id = l.campaign_id
    left join public.voiceup_campaign_certificate_settings cs on cs.workspace_id = l.workspace_id and cs.campaign_id = l.campaign_id
    left join public.voiceup_participation_certificates pc
      on pc.workspace_id = l.workspace_id and pc.campaign_id = l.campaign_id and pc.supporter_id = l.supporter_id
  ) q;
  return jsonb_build_object('items', v_items);
end;
$$;

revoke all on function public.voiceup_get_my_paper_certificate_status_v1() from public, anon;
grant execute on function public.voiceup_get_my_paper_certificate_status_v1() to authenticated;
