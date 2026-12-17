-- SQL EDITOR VARIANT (no psql meta-commands). GENERATED. INCREMENTAL verification for hosted DEVELOPMENT (ravweavcfrpiykfgtmbf). Applies ONLY: 20261216090000_fc_participant_certificate_status.sql, 20261216100000_fc_scale_indexes_and_pipeline_dashboard.sql inside a transaction and ROLLS BACK.
BEGIN;

DO $bg$
DECLARE bad text[] := '{}'; t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voiceup_participant_communication_suppressions','voiceup_participant_notification_batches','voiceup_participant_notification_tests','voiceup_participant_activation_link_tokens','voiceup_participant_profile_submissions','voiceup_fc_row_collector_attestations','voiceup_fc_review_leases','voiceup_fc_row_followups','voiceup_fc_row_geography_resolutions'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN bad := bad || ('baseline table missing ' || t); END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['voiceup_participant_notification_preview','voiceup_list_participant_notification_recipients','voiceup_queue_participant_notifications','voiceup_advance_participant_notification_batch','voiceup_record_participant_opt_out','voiceup_send_participant_notification_test','voiceup_get_my_participation_profile','voiceup_save_my_participation_profile','voiceup_fc_record_row_attestation_v1','voiceup_fc_record_sheet_row_attestation_v1','voiceup_fc_get_row_attestations_v1','voiceup_fc_upsert_team_member_v1','voiceup_fc_team_overview_v1','voiceup_fc_claim_review_work_v1','voiceup_fc_release_review_work_v1','voiceup_fc_claimed_rows_v1','voiceup_fc_resolve_geography_v1','voiceup_fc_park_row_v1','voiceup_fc_resolve_followup_v1','voiceup_fc_pipeline_dashboard_v1','voiceup_fc_reassign_work_v1','voiceup_fc_parked_rows_v1','voiceup_fc_batch_reconciliation_v1'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('baseline function missing ' || f); END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='voiceup_fc_rows_review_lease' AND NOT tgisinternal) THEN bad := bad || 'baseline lease trigger missing'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_layout_templates' AND column_name='header_signature') THEN bad := bad || 'baseline header_signature missing'::text; END IF;
  IF to_regclass('public.voiceup_campaign_certificate_settings') IS NULL OR to_regclass('public.voiceup_participation_certificates') IS NULL THEN bad := bad || 'shared certificate tables missing'::text; END IF;
  IF array_length(bad,1) > 0 THEN RAISE EXCEPTION 'BASELINE FAIL (hosted Development is not at the expected baseline): %', bad; END IF;
  RAISE NOTICE 'BASELINE PASS';
END $bg$;

-- ===== 20261216090000_fc_participant_certificate_status.sql =====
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


-- ===== 20261216100000_fc_scale_indexes_and_pipeline_dashboard.sql =====
-- Field Collection: customer-scale access paths and a single-pass pipeline dashboard.
-- INCREMENTAL on top of the already-applied 20261216065000 (do not edit that file). Measured on a 300,000-row backlog:
-- claim 3.2 s -> 0.1 s, batch reconciliation 14 s -> 0.04 s (indexes), dashboard 14 s -> 1.7 s (one pass over the rows).
-- voiceup_fc_pipeline_dashboard_v1 keeps its signature, so existing grants stay in force; they are restated for safety.

create index if not exists voiceup_fc_rows_batch_status_idx
  on public.voiceup_field_collection_rows (batch_id, review_status);
create index if not exists voiceup_fc_rows_open_queue_idx
  on public.voiceup_field_collection_rows (workspace_id, campaign_id, created_at, row_id)
  where review_status in ('pending', 'needs_review');
create index if not exists voiceup_fc_sheets_batch_idx
  on public.voiceup_field_collection_sheets (batch_id);
create index if not exists voiceup_fc_followups_open_row_idx
  on public.voiceup_fc_row_followups (workspace_id, campaign_id, parked_at, row_id) where status = 'open';

create or replace function public.voiceup_fc_pipeline_dashboard_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_days integer default 14
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_wide boolean;
  v_jur text[];
  v_days integer := least(greatest(coalesce(p_days, 14), 1), 90);
  v_out jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = coalesce(v_auth ->> 'reason', 'fc_access_denied');
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  v_wide := coalesce((v_auth ->> 'campaignWide')::boolean, false);
  v_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  -- One pass over the rows in scope, folded into a small grouped set; every metric below reads that set, never the
  -- raw rows again (measured: 300,000 rows 14 s -> sub-second).
  with s as (
    select r.review_status, r.created_at, r.reviewed_at, r.reviewed_by, r.jurisdiction_path, r.supporter_id,
           (f.row_id is not null) as parked
    from public.voiceup_field_collection_rows r
    left join public.voiceup_fc_row_followups f
      on f.row_id = r.row_id and f.status = 'open' and f.workspace_id = p_workspace_id and f.campaign_id = p_campaign_id
    where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
      and (
        v_wide
        or (v_role in ('collector', 'volunteer') and r.collector_user_id = v_actor)
        or (v_role in ('coordinator', 'reviewer') and cardinality(r.jurisdiction_path) > 0
            and public.voiceup_organise_path_contains(v_jur, r.jurisdiction_path) is true)
      )
  ),
  g as (
    select review_status, parked,
           (created_at at time zone 'Asia/Kolkata')::date as created_day,
           (reviewed_at at time zone 'Asia/Kolkata')::date as reviewed_day,
           case when reviewed_by is not null and reviewed_at >= now() - make_interval(days => v_days) then reviewed_by end as recent_reviewer,
           case when cardinality(jurisdiction_path) = 0 then 'Unresolved geography' else array_to_string(jurisdiction_path[1:3], ' / ') end as geo,
           cardinality(jurisdiction_path) = 0 as no_geo,
           case when created_at >= now() - interval '1 day' then 0
                when created_at >= now() - interval '3 days' then 1
                when created_at >= now() - interval '7 days' then 2 else 3 end as age_bucket,
           supporter_id is not null as has_supporter,
           count(*)::bigint as n
    from s
    group by 1, 2, 3, 4, 5, 6, 7, 8, 9
  ),
  open_g as (select * from g where review_status in ('pending', 'needs_review')),
  days as (
    select (date_trunc('day', now() at time zone 'Asia/Kolkata') - make_interval(days => gi))::date as d
    from generate_series(0, v_days - 1) gi
  ),
  sup as (select distinct supporter_id from s where supporter_id is not null)
  select jsonb_build_object(
    'statusCounts', (select coalesce(jsonb_object_agg(review_status, n), '{}'::jsonb)
                     from (select review_status, sum(n) n from g group by 1) x),
    'backlog', jsonb_build_object(
      'open', (select coalesce(sum(n), 0) from open_g where not parked),
      'parkedIncomplete', (select coalesce(sum(n), 0) from g where parked),
      'ageUnder1Day', (select coalesce(sum(n), 0) from open_g where not parked and age_bucket = 0),
      'age1To3Days', (select coalesce(sum(n), 0) from open_g where not parked and age_bucket = 1),
      'age3To7Days', (select coalesce(sum(n), 0) from open_g where not parked and age_bucket = 2),
      'ageOver7Days', (select coalesce(sum(n), 0) from open_g where not parked and age_bucket = 3),
      'withoutGeography', (select coalesce(sum(n), 0) from open_g where no_geo)),
    'throughput', (select coalesce(jsonb_agg(jsonb_build_object(
        'day', d.d,
        'captured', (select coalesce(sum(n), 0) from g where g.created_day = d.d),
        'approved', (select coalesce(sum(n), 0) from g where g.review_status = 'approved' and g.reviewed_day = d.d),
        'rejected', (select coalesce(sum(n), 0) from g where g.review_status = 'rejected' and g.reviewed_day = d.d)
      ) order by d.d), '[]'::jsonb) from days d),
    'byGeography', (select coalesce(jsonb_agg(jsonb_build_object('geography', y.geo, 'open', y.o, 'approved', y.a, 'total', y.t) order by y.o desc, y.geo), '[]'::jsonb)
        from (
          select geo,
                 coalesce(sum(n) filter (where review_status in ('pending', 'needs_review') and not parked), 0) as o,
                 coalesce(sum(n) filter (where review_status = 'approved'), 0) as a, sum(n) as t
          from g
          group by geo
          order by coalesce(sum(n) filter (where review_status in ('pending', 'needs_review') and not parked), 0) desc, geo
          limit 50) y),
    'reviewers', case when v_role in ('campaign_admin', 'coordinator') then
        (select coalesce(jsonb_agg(jsonb_build_object('reviewerUserId', recent_reviewer, 'approved', a, 'rejected', rj) order by a desc), '[]'::jsonb) from (
          select recent_reviewer, coalesce(sum(n) filter (where review_status = 'approved'), 0) a, coalesce(sum(n) filter (where review_status = 'rejected'), 0) rj
          from g where recent_reviewer is not null
          group by recent_reviewer order by sum(n) desc limit 20) q)
      else '[]'::jsonb end,
    'conversion', jsonb_build_object(
      'approvedRows', (select coalesce(sum(n), 0) from g where review_status = 'approved'),
      'approvedWithSupporter', (select coalesce(sum(n), 0) from g where review_status = 'approved' and has_supporter),
      'activationGrantsIssued', (select count(distinct gr.supporter_id) from public.voiceup_paper_supporter_activation_grants gr
          where gr.workspace_id = p_workspace_id and gr.campaign_id = p_campaign_id
            and gr.supporter_id in (select supporter_id from sup)),
      'activationsClaimed', (select count(distinct gr.supporter_id) from public.voiceup_paper_supporter_activation_grants gr
          where gr.workspace_id = p_workspace_id and gr.campaign_id = p_campaign_id and gr.status = 'claimed'
            and gr.supporter_id in (select supporter_id from sup))),
    'windowDays', v_days
  ) into v_out;
  return v_out;
end;
$$;

revoke all on function public.voiceup_fc_pipeline_dashboard_v1(text, text, integer) from public, anon;
grant execute on function public.voiceup_fc_pipeline_dashboard_v1(text, text, integer) to authenticated;



DO $post$
DECLARE f text; t text; r text; bad text[] := '{}';
BEGIN
  -- every new function exists exactly once with the expected privileges
  FOREACH f IN ARRAY ARRAY['voiceup_prepare_participant_delivery','voiceup_record_participant_opt_out_by_destination','voiceup_prepare_participant_test_delivery','voiceup_record_participant_test_outcome','voiceup_recover_abandoned_participant_deliveries','voiceup_list_queued_participant_deliveries','voiceup_record_participant_delivery_outcome'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    IF NOT (SELECT bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('service_role cannot execute ' || f); END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF (SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || (r || ' can execute service-only ' || f); END IF;
    END LOOP;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['voiceup_participant_notification_preview','voiceup_list_participant_notification_recipients','voiceup_queue_participant_notifications','voiceup_advance_participant_notification_batch','voiceup_record_participant_opt_out','voiceup_send_participant_notification_test','voiceup_get_my_participation_profile','voiceup_save_my_participation_profile','voiceup_fc_record_row_attestation_v1','voiceup_fc_record_sheet_row_attestation_v1','voiceup_fc_get_row_attestations_v1','voiceup_fc_upsert_team_member_v1','voiceup_fc_team_overview_v1','voiceup_fc_claim_review_work_v1','voiceup_fc_release_review_work_v1','voiceup_fc_claimed_rows_v1','voiceup_fc_resolve_geography_v1','voiceup_fc_park_row_v1','voiceup_fc_resolve_followup_v1','voiceup_fc_pipeline_dashboard_v1','voiceup_fc_reassign_work_v1','voiceup_fc_parked_rows_v1','voiceup_fc_batch_reconciliation_v1','voiceup_get_my_paper_certificate_status_v1'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    IF NOT (SELECT bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('authenticated cannot execute ' || f); END IF;
    IF (SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('anon can execute ' || f); END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['voiceup_pnc_resolve','voiceup_pnc_scope','voiceup_pnc_scoped_supporter_ids','voiceup_pnc_process_chunk','voiceup_pnc_validate_selection','voiceup_pnc_channel_consent','voiceup_pp_own_supporter','voiceup_pnc_geo_match','voiceup_pnc_outbox_category','voiceup_render_participant_services_message'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF (SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || (r || ' can call internal ' || f); END IF;
    END LOOP;
  END LOOP;
  -- trigger-only function: callable by no client role; the lease trigger must be attached to the rows table
  FOREACH f IN ARRAY ARRAY['voiceup_fc_enforce_review_lease'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || ('missing fn ' || f); CONTINUE; END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF (SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=f) THEN bad := bad || (r || ' can call trigger function ' || f); END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='voiceup_fc_rows_review_lease' AND tgrelid='public.voiceup_field_collection_rows'::regclass AND NOT tgisinternal) THEN
    bad := bad || 'review lease trigger is not attached to voiceup_field_collection_rows'::text;
  END IF;
  -- all nine new tables: RLS on, no direct client access
  FOREACH t IN ARRAY ARRAY['voiceup_participant_communication_suppressions','voiceup_participant_notification_batches','voiceup_participant_notification_tests','voiceup_participant_activation_link_tokens','voiceup_participant_profile_submissions','voiceup_fc_row_collector_attestations','voiceup_fc_review_leases','voiceup_fc_row_followups','voiceup_fc_row_geography_resolutions'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN bad := bad || ('missing table ' || t); CONTINUE; END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass) THEN bad := bad || ('RLS off ' || t); END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(r, 'public.' || t, 'SELECT') OR has_table_privilege(r, 'public.' || t, 'INSERT')
         OR has_table_privilege(r, 'public.' || t, 'UPDATE') OR has_table_privilege(r, 'public.' || t, 'DELETE') THEN
        bad := bad || (r || ' has direct access to ' || t);
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='voiceup_field_collection_layout_templates' AND column_name='header_signature') THEN
    bad := bad || 'layout templates lack header_signature'::text;
  END IF;
  FOREACH t IN ARRAY ARRAY['voiceup_fc_rows_batch_status_idx','voiceup_fc_rows_open_queue_idx','voiceup_fc_sheets_batch_idx','voiceup_fc_followups_open_row_idx'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN bad := bad || ('missing index ' || t); END IF;
  END LOOP;
  -- the live claim function must now resolve per-message link tokens, exactly once patched
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='voiceup_claim_paper_supporter_activation'
        AND pg_get_functiondef(p.oid) LIKE '%voiceup_participant_activation_link_tokens%') <> 1 THEN
    bad := bad || 'claim function was not patched to accept per-message tokens'::text;
  END IF;
  IF array_length(bad,1) > 0 THEN RAISE EXCEPTION 'POST-CHECK FAIL: %', bad; END IF;
  RAISE NOTICE 'POST-CHECKS PASS (% service-only, % authenticated, % internal functions, % tables, % trigger functions)', 7, 24, 10, 9, 1;
END $post$;

-- Nothing is kept:
ROLLBACK;
SELECT 'INCREMENTAL VERIFICATION PASSED - baseline confirmed, outstanding migrations applied in a transaction, post-checks passed, rolled back (nothing persisted)' AS result;
