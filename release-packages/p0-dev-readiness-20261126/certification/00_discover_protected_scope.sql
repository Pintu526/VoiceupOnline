begin read only;

select
  w.id as workspace_id,
  c ->> 'id' as campaign_id,
  c ->> 'slug' as campaign_slug,
  c ->> 'title' as campaign_title,
  c ->> 'status' as campaign_status
from public.voiceup_workspaces as w
cross join lateral jsonb_array_elements(coalesce(w.data -> 'campaigns', '[]'::jsonb)) as c
where lower(coalesce(c ->> 'slug', '')) like any (array['%gau%', '%gsaa%', '%odisha%'])
   or lower(coalesce(c ->> 'title', '')) like any (array['%gau%', '%gsaa%', '%odisha%'])
order by w.id, c ->> 'id';

select
  workspace_id,
  campaign_id,
  slug,
  status
from public.voiceup_public_campaign_index
where lower(coalesce(slug, '')) like any (array['%gau%', '%gsaa%', '%odisha%'])
order by workspace_id, campaign_id;

select
  table_name,
  string_agg(column_name, ', ' order by ordinal_position) as columns
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'voiceup_workspaces',
    'voiceup_public_campaign_index',
    'voiceup_participation_requests',
    'voiceup_participation_request_audit',
    'voiceup_supporter_accounts',
    'voiceup_supporter_media',
    'voiceup_workspace_members',
    'workspace_resource_members',
    'voiceup_participation_certificates',
    'voiceup_campaign_certificate_settings',
    'voiceup_campaign_certificate_templates',
    'voiceup_gp_campaign_configuration',
    'voiceup_gp_ledger',
    'voiceup_gp_wallets',
    'voiceup_field_collection_audit',
    'audit_logs'
  )
group by table_name
order by table_name;

commit;
