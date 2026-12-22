-- Field Collection: pipeline dashboard without temporary-file work (DEF-01, 22 Dec 2026).
-- FORWARD on top of 20261216100000 (that file is unchanged). Same signature, grants, authorization and output.
-- Measured plan on 300,000 rows: the rows in scope were copied to a temporary file and then sorted on nine keys on disk, to
-- produce four groups. Changes:
--   1. the scope is planned into each use instead of being copied;
--   2. a per-function work_mem of 32 MB lets the planner group by hashing (it overestimates the number of groups, so the
--      memory really used stays small, and larger results still spill safely);
--   3. for coordinators and reviewers the existing geography function decides once per distinct path, not once per row;
--   4. activation grants are counted in one pass instead of two.
create or replace function public.voiceup_fc_pipeline_dashboard_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_days integer default 14
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
set work_mem = '32MB'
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

  -- One pass over the rows in scope, folded into a small grouped set; every metric below reads that set, never the raw
  -- rows again. The scope is one definition, planned into each of its two uses and never written to a temporary file.
  with paths as materialized (
    select distinct r.jurisdiction_path as path from public.voiceup_field_collection_rows r
    where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
  ),
  allowed_paths as materialized (
    -- The same authorization function decides, once per distinct path instead of once per row ("materialized" keeps the
    -- planner from pushing it back down to the rows). Not evaluated for the other roles.
    select path from paths where cardinality(path) > 0 and public.voiceup_organise_path_contains(v_jur, path) is true
  ),
  s as not materialized (
    select r.review_status, r.created_at, r.reviewed_at, r.reviewed_by, r.jurisdiction_path, r.supporter_id,
           (f.row_id is not null) as parked
    from public.voiceup_field_collection_rows r
    left join public.voiceup_fc_row_followups f
      on f.row_id = r.row_id and f.status = 'open' and f.workspace_id = p_workspace_id and f.campaign_id = p_campaign_id
    where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
      and (
        v_wide
        or (v_role in ('collector', 'volunteer') and r.collector_user_id = v_actor)
        or (v_role in ('coordinator', 'reviewer') and r.jurisdiction_path in (select a.path from allowed_paths a))
      )
  ),
  g as materialized (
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
  grants as (
    select count(distinct gr.supporter_id) as issued,
           count(distinct gr.supporter_id) filter (where gr.status = 'claimed') as claimed
    from public.voiceup_paper_supporter_activation_grants gr
    where gr.workspace_id = p_workspace_id and gr.campaign_id = p_campaign_id
      and gr.supporter_id in (select s.supporter_id from s where s.supporter_id is not null)
  )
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
      'activationGrantsIssued', (select issued from grants),
      'activationsClaimed', (select claimed from grants)),
    'windowDays', v_days
  ) into v_out;
  return v_out;
end;
$$;

revoke all on function public.voiceup_fc_pipeline_dashboard_v1(text, text, integer) from public, anon;
grant execute on function public.voiceup_fc_pipeline_dashboard_v1(text, text, integer) to authenticated;
