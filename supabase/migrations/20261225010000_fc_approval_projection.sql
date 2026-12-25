-- Preserve the FC09 merge and its ACL. Normalize only Field Collection paper payloads.
CREATE OR REPLACE FUNCTION public.voiceup_merge_authoritative_field_collection_state(
  target_workspace_id text,
  incoming_state jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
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
    select (
      public.voiceup_sanitize_paper_review_payload(review.review_payload)
      || jsonb_strip_nulls(jsonb_build_object(
        'id', review.review_item_id,
        'campaignId', review.campaign_id,
        'status', 'Approved',
        'supporterId', review.supporter_id,
        'approvalKey', review.approval_key,
        'uploadFingerprint', review.upload_fingerprint,
        'sourceRowFingerprint', review.source_row_fingerprint,
        'reviewVersion', review.version,
        'historicalLinkUncertain', review.historical_link_uncertain,
        'consentVersion', review.consent ->> 'consentVersion',
        'consentTextSnapshot', review.consent ->> 'consentTextSnapshot',
        'consentSource', review.consent ->> 'consentSource',
        'consentHistory', review.consent -> 'consentHistory',
        'verifiedReviewerUserId', review.consent ->> 'verifiedReviewerUserId',
        'reviewedByUserId', review.consent ->> 'verifiedReviewerUserId',
        'reviewedAt', review.consent ->> 'reviewedAt',
        'reportedCaptureAt', review.consent ->> 'reportedCaptureAt',
        'serverRecordedAt', review.consent ->> 'serverRecordedAt',
        'collectorVerificationStatus', review.consent -> 'collectorAttribution' ->> 'verificationStatus',
        'collectorAttribution', review.consent -> 'collectorAttribution'
      ))
    ) as item
    from public.voiceup_scan_review_items review
    where review.workspace_id = target_workspace_id
      and review.status = 'approved'
    union all
    select (
      (value - 'fileUrl' - 'scanFileUrl')
      || case
        when public.voiceup_is_unsafe_evidence_value(value ->> 'filePath') then jsonb_build_object('filePath', null)
        else '{}'::jsonb
      end
    ) as item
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
    select case when supporter.supporter_payload->>'sourceType'='paper_field_collection' then
      (supporter.supporter_payload - 'fileUrl' - 'scanFileUrl' - 'privateEvidencePath' - 'evidenceBbox')
      || jsonb_build_object(
        'id',supporter.supporter_id,'campaignId',supporter.campaign_id,
        'source','scan','signedAt',supporter.supporter_payload->>'createdAt',
        'status',coalesce(nullif(supporter.supporter_payload->>'status',''),'pending')
      )
    else supporter.supporter_payload - 'fileUrl' - 'scanFileUrl' end as item
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = target_workspace_id
    union all
    select case
      when (value ->> 'source') in ('scan', 'field')
        then value - 'fileUrl' - 'scanFileUrl'
      else value
    end as item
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

REVOKE ALL ON FUNCTION public.voiceup_merge_authoritative_field_collection_state(text, jsonb)
  FROM public, anon, authenticated, service_role;

-- Reuse the existing BEFORE data merger and AFTER public-index sync. Do not
-- copy the workspace back from the browser or overwrite another tenant.
create function public.voiceup_fc_publish_approval_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if not exists (
    select 1 from public.voiceup_scan_approval_ledger l
    where l.workspace_id=new.workspace_id and l.campaign_id=new.campaign_id
      and l.supporter_id=new.supporter_id and l.review_item_id=new.linked_review_item_id
      and l.result_status='approval_completed'
  ) then raise exception 'fc_projection_missing_authoritative_approval'; end if;
  update public.voiceup_workspaces w set data=w.data, updated_at=clock_timestamp()
    where w.id=new.workspace_id;
  if not found then raise exception 'fc_projection_workspace_missing'; end if;
  return new;
end;
$$;
revoke all on function public.voiceup_fc_publish_approval_v1() from public,anon,authenticated,service_role;
create trigger voiceup_fc_publish_approval after update of review_status on public.voiceup_field_collection_rows
for each row when (old.review_status is distinct from 'approved' and new.review_status='approved')
execute function public.voiceup_fc_publish_approval_v1();
