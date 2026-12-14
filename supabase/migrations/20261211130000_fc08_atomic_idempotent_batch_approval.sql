-- FC08: Complete Atomic and Idempotent Batch Approval
-- 1. Ensures campaign metrics in public.voiceup_public_campaign_index stay
--    transactionally consistent with voiceup_scan_supporters and
--    voiceup_scan_review_items after single and batch paper approvals.
-- 2. Hardens voiceup_merge_authoritative_field_collection_state ordering and
--    deduplication so concurrent reviewers and reloads retain every approved
--    supporter without losing earlier records or overwriting committed approvals.

create or replace function public.voiceup_merge_authoritative_field_collection_state(
  target_workspace_id text,
  incoming_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  result jsonb := coalesce(incoming_state, '{}'::jsonb);
  incoming_scans jsonb;
  incoming_signers jsonb;
  incoming_audits jsonb;
  merged_scans jsonb;
  merged_signers jsonb;
  merged_audits jsonb;
begin
  incoming_scans := case when jsonb_typeof(result -> 'scanItems') = 'array' then result -> 'scanItems' else '[]'::jsonb end;
  incoming_signers := case when jsonb_typeof(result -> 'signers') = 'array' then result -> 'signers' else '[]'::jsonb end;
  incoming_audits := case when jsonb_typeof(result -> 'auditLogs') = 'array' then result -> 'auditLogs' else '[]'::jsonb end;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_scans
  from (
    select review.review_payload
      || jsonb_build_object(
        'id', review.review_item_id,
        'campaignId', review.campaign_id,
        'status', 'Approved',
        'supporterId', review.supporter_id,
        'approvalKey', review.approval_key,
        'uploadFingerprint', review.upload_fingerprint,
        'sourceRowFingerprint', review.source_row_fingerprint,
        'reviewVersion', review.version,
        'historicalLinkUncertain', review.historical_link_uncertain
      ) as item
    from public.voiceup_scan_review_items review
    where review.workspace_id = target_workspace_id
      and review.status = 'approved'
    union all
    select value as item
    from jsonb_array_elements(incoming_scans)
    where not exists (
      select 1
      from public.voiceup_scan_review_items authoritative
      where authoritative.workspace_id = target_workspace_id
        and authoritative.status = 'approved'
        and authoritative.review_item_id = value ->> 'id'
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_signers
  from (
    select supporter.supporter_payload as item
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = target_workspace_id
    union all
    select value as item
    from jsonb_array_elements(incoming_signers)
    where not exists (
      select 1
      from public.voiceup_scan_supporters authoritative
      where authoritative.workspace_id = target_workspace_id
        and (
          authoritative.supporter_id = value ->> 'id'
          or authoritative.review_item_id = value ->> 'sourceScanItemId'
        )
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_audits
  from (
    select item
    from (
      select audit.audit_payload as item
      from public.voiceup_field_collection_audit audit
      where audit.workspace_id = target_workspace_id
      union all
      select value as item
      from jsonb_array_elements(incoming_audits)
      where not exists (
        select 1
        from public.voiceup_field_collection_audit authoritative
        where authoritative.workspace_id = target_workspace_id
          and authoritative.audit_payload ->> 'id' = value ->> 'id'
      )
    ) unsorted
    order by coalesce(unsorted.item ->> 'createdAt', '') desc, coalesce(unsorted.item ->> 'id', '') desc
    limit 500
  ) merged;

  result := jsonb_set(result, '{scanItems}', merged_scans, true);
  result := jsonb_set(result, '{signers}', merged_signers, true);
  result := jsonb_set(result, '{auditLogs}', merged_audits, true);
  return result;
end;
$$;

revoke all on function public.voiceup_merge_authoritative_field_collection_state(text, jsonb)
  from public, anon, authenticated, service_role;

-- Update public campaign index projection trigger so paper scan metrics stay
-- transactionally synchronized whenever approve_voiceup_scan_review_item or
-- workspace saves update voiceup_workspaces.data.
create or replace function public.voiceup_sync_public_campaign_index_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  campaign jsonb;
  campaign_id_text text;
  scan_items_json jsonb;
  public_authorities jsonb;
  public_metrics jsonb;
  campaign_total integer;
  campaign_verified integer;
  campaign_pending integer;
  campaign_duplicates integer;
  campaign_online integer;
  campaign_scanned integer;
  campaign_digital_supporters integer;
  campaign_paper_digitised integer;
  campaign_active_geo integer;
  campaign_paper_received integer;
  campaign_paper_pending integer;
  campaign_target numeric;
begin
  if jsonb_typeof(new.data) is distinct from 'object'
     or jsonb_typeof(coalesce(new.data->'campaigns', '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(new.data->'signers', '[]'::jsonb)) is distinct from 'array'
     or nullif(btrim(new.data #>> '{organization,id}'), '') is null then
    raise exception using message = 'authoritative_workspace_state_invalid';
  end if;

  scan_items_json := case
    when jsonb_typeof(new.data->'scanItems') = 'array' then new.data->'scanItems'
    else '[]'::jsonb
  end;

  for campaign in
    select value from jsonb_array_elements(new.data->'campaigns') value
    where value->>'status' = 'Published'
  loop
    if nullif(btrim(campaign->>'id'), '') is null
       or nullif(lower(btrim(campaign->>'slug')), '') is null then
      raise exception using message = 'public_projection_identity_invalid';
    end if;

    campaign_id_text := campaign->>'id';

    select
      count(*)::integer,
      count(*) filter (where signer->>'status' = 'verified')::integer,
      count(*) filter (where signer->>'status' = 'pending')::integer,
      count(*) filter (where signer->>'status' = 'duplicate')::integer,
      count(*) filter (where signer->>'source' = 'online')::integer,
      count(*) filter (where signer->>'source' = 'scan')::integer,
      count(*) filter (
        where signer->>'status' = 'verified'
          and (signer->>'source' = 'online' or coalesce(signer->>'digitalSupportedAt', '') <> '')
      )::integer,
      count(*) filter (where signer->>'source' in ('scan', 'field'))::integer,
      count(distinct concat_ws(
        '|',
        signer#>>'{locationReference,authority}',
        signer#>>'{locationReference,sourceDataset}',
        signer#>>'{locationReference,datasetVersion}',
        signer#>>'{locationReference,canonicalNodeId}'
      )) filter (
        where signer->>'status' = 'verified'
          and signer#>>'{locationReference,verificationState}' = 'canonical_verified'
      )::integer
    into
      campaign_total,
      campaign_verified,
      campaign_pending,
      campaign_duplicates,
      campaign_online,
      campaign_scanned,
      campaign_digital_supporters,
      campaign_paper_digitised,
      campaign_active_geo
    from jsonb_array_elements(new.data->'signers') signer
    where signer->>'campaignId' = campaign_id_text;

    select
      greatest(
        coalesce(campaign_paper_digitised, 0),
        count(*) filter (where scan->>'campaignId' = campaign_id_text)::integer
      ),
      count(*) filter (
        where scan->>'campaignId' = campaign_id_text
          and scan->>'status' = 'Needs review'
      )::integer
    into campaign_paper_received, campaign_paper_pending
    from jsonb_array_elements(scan_items_json) scan;

    campaign_target := case
      when coalesce(campaign->>'maxSignersAllowed', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'maxSignersAllowed')::numeric > 0
        then (campaign->>'maxSignersAllowed')::numeric
      when coalesce(campaign->>'goal', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'goal')::numeric > 0
        then (campaign->>'goal')::numeric
      else 0
    end;

    public_metrics := jsonb_build_object(
      'total', campaign_total,
      'verified', campaign_verified,
      'pending', campaign_pending,
      'duplicates', campaign_duplicates,
      'online', campaign_online,
      'scanned', campaign_scanned,
      'digitalSupporters', campaign_digital_supporters,
      'paperRecordsDigitised', campaign_paper_digitised,
      'verifiedSupporters', campaign_verified,
      'activeGeographyCoverage', campaign_active_geo,
      'paperRecordsReceived', campaign_paper_received,
      'paperRecordsPending', campaign_paper_pending,
      'progress', case when campaign_target > 0
        then least(round((campaign_verified::numeric / campaign_target) * 100), 100)::integer
        else 0 end
    );

    select coalesce(jsonb_agg(authority - 'jurisdictionLocationReference'), '[]'::jsonb)
      into public_authorities
    from jsonb_array_elements(coalesce(new.data->'authorities', '[]'::jsonb)) authority
    where (nullif(authority->>'category', '') is null or authority->>'category' = 'Any'
           or authority->>'category' = campaign->>'category')
      and (nullif(authority->>'state', '') is null or nullif(campaign->>'state', '') is null
           or authority->>'state' = campaign->>'state')
      and (nullif(authority->>'district', '') is null or nullif(campaign->>'district', '') is null
           or authority->>'district' = campaign->>'district');

    insert into public.voiceup_public_campaign_index(
      workspace_id, campaign_id, slug, status, campaign,
      organization, authorities, metrics, updated_at
    ) values (
      new.id, btrim(campaign->>'id'), btrim(campaign->>'slug'), 'Published',
      public.voiceup_sanitize_public_campaign_v1(campaign),
      public.voiceup_sanitize_public_organization_v1(new.data->'organization'),
      public_authorities, public_metrics, new.updated_at
    ) on conflict (workspace_id, campaign_id) do update set
      slug = excluded.slug, status = excluded.status, campaign = excluded.campaign,
      organization = excluded.organization, authorities = excluded.authorities,
      metrics = excluded.metrics, updated_at = excluded.updated_at;
  end loop;

  delete from public.voiceup_public_campaign_index existing
  where existing.workspace_id = new.id
    and not exists (
      select 1 from jsonb_array_elements(new.data->'campaigns') campaign_row
      where campaign_row->>'status' = 'Published'
        and btrim(campaign_row->>'id') = existing.campaign_id
    );
  return new;
end;
$$;

revoke all on function public.voiceup_sync_public_campaign_index_v1()
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
