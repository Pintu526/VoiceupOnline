begin read only;

with protected_scope(workspace_id, campaign_id, campaign_slug) as (
  values
    ('workspace-1795578093247-25f9da76d520', 'cmp-1795578093248-4a769672f632', 'odisha-cow-slaughter-prevention-act-2024'),
    ('workspace-dev-gau-samman-1787233579545', 'cmp-goudhan-gau-samman', 'gau-samman-ahvaan-abhiyan')
),
fingerprints as (
  select 'voiceup_workspaces' as entity, count(*)::bigint as row_count,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), '')) as fingerprint
  from (select w.* from public.voiceup_workspaces w join protected_scope s on s.workspace_id = w.id) t
  union all
  select 'voiceup_public_campaign_index', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select p.* from public.voiceup_public_campaign_index p join protected_scope s on s.workspace_id = p.workspace_id and s.campaign_id = p.campaign_id) t
  union all
  select 'campaigns', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select c.* from public.campaigns c join protected_scope s on s.campaign_id = c.id::text or s.campaign_slug = c.slug) t
  union all
  select 'voiceup_participation_requests', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select p.* from public.voiceup_participation_requests p join protected_scope s on s.workspace_id = p.workspace_id) t
  union all
  select 'voiceup_participation_request_audit', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select a.* from public.voiceup_participation_request_audit a join protected_scope s on s.workspace_id = a.workspace_id) t
  union all
  select 'voiceup_supporter_accounts', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select a.* from public.voiceup_supporter_accounts a join protected_scope s on s.workspace_id = a.workspace_id and s.campaign_id = a.campaign_id) t
  union all
  select 'auth.users', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select u.* from auth.users u where u.id in (
    select a.auth_user_id from public.voiceup_supporter_accounts a join protected_scope s on s.workspace_id = a.workspace_id and s.campaign_id = a.campaign_id
  )) t
  union all
  select 'auth.audit_log_entries', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select a.* from auth.audit_log_entries a where exists (
    select 1 from public.voiceup_supporter_accounts sa join protected_scope s on s.workspace_id = sa.workspace_id and s.campaign_id = sa.campaign_id
    where a.payload::text like '%' || sa.auth_user_id::text || '%'
  )) t
  union all
  select 'voiceup_supporter_media', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select m.* from public.voiceup_supporter_media m join protected_scope s on s.workspace_id = m.workspace_id and s.campaign_id = m.campaign_id) t
  union all
  select 'storage.objects', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select o.* from storage.objects o where exists (
    select 1 from public.voiceup_supporter_media m join protected_scope s on s.workspace_id = m.workspace_id and s.campaign_id = m.campaign_id
    where o.bucket_id = m.storage_bucket and o.name = m.storage_path
  )) t
  union all
  select 'voiceup_workspace_members', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select m.* from public.voiceup_workspace_members m join protected_scope s on s.workspace_id = m.workspace_id) t
  union all
  select 'workspace_resource_members', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select m.* from public.workspace_resource_members m join protected_scope s on s.workspace_id = m.workspace_id) t
  union all
  select 'voiceup_participation_certificates', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select c.* from public.voiceup_participation_certificates c join protected_scope s on s.workspace_id = c.workspace_id and s.campaign_id = c.campaign_id) t
  union all
  select 'voiceup_campaign_certificate_settings', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select c.* from public.voiceup_campaign_certificate_settings c join protected_scope s on s.workspace_id = c.workspace_id and s.campaign_id = c.campaign_id) t
  union all
  select 'voiceup_campaign_certificate_templates', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select c.* from public.voiceup_campaign_certificate_templates c join protected_scope s on s.workspace_id = c.workspace_id and s.campaign_id = c.campaign_id) t
  union all
  select 'voiceup_certificate_audit', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select a.* from public.voiceup_certificate_audit a join protected_scope s on s.workspace_id = a.workspace_id and s.campaign_id = a.campaign_id) t
  union all
  select 'voiceup_gp_campaign_configuration', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select g.* from public.voiceup_gp_campaign_configuration g join protected_scope s on s.workspace_id = g.workspace_id and s.campaign_id = g.campaign_id) t
  union all
  select 'voiceup_gp_ledger', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select g.* from public.voiceup_gp_ledger g join protected_scope s on s.workspace_id = g.workspace_id and s.campaign_id = g.campaign_id) t
  union all
  select 'voiceup_gp_wallets', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select g.* from public.voiceup_gp_wallets g join protected_scope s on s.workspace_id = g.workspace_id and s.campaign_id = g.campaign_id) t
  union all
  select 'voiceup_scan_review_items', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.voiceup_scan_review_items x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.campaign_id) t
  union all
  select 'voiceup_scan_supporters', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.voiceup_scan_supporters x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.campaign_id) t
  union all
  select 'voiceup_scan_approval_ledger', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.voiceup_scan_approval_ledger x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.campaign_id) t
  union all
  select 'voiceup_field_collection_audit', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.voiceup_field_collection_audit x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.campaign_id) t
  union all
  select 'voiceup_coordinators', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.voiceup_coordinators x join protected_scope s on s.workspace_id = x.workspace_id) t
  union all
  select 'voiceup_coordinator_campaigns', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.voiceup_coordinator_campaigns x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.campaign_id) t
  union all
  select 'voiceup_coordinator_referrals', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.voiceup_coordinator_referrals x join protected_scope s on s.workspace_id = x.workspace_id) t
  union all
  select 'vboss_resource_location_configurations', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.vboss_resource_location_configurations x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.resource_id) t
  union all
  select 'vboss_resource_location_paths', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.vboss_resource_location_paths x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.resource_id) t
  union all
  select 'vboss_resource_location_audit', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select x.* from public.vboss_resource_location_audit x join protected_scope s on s.workspace_id = x.workspace_id and s.campaign_id = x.resource_id) t
  union all
  select 'audit_logs', count(*)::bigint,
    md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by md5(to_jsonb(t)::text)), ''))
  from (select a.* from public.audit_logs a join protected_scope s on s.campaign_id = a.campaign_id::text) t
)
select entity, row_count, fingerprint
from fingerprints
order by entity;

commit;
