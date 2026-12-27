-- Reusable Multi-Campaign Public Portal Directory v2 (LOCAL DRAFT — DO NOT APPLY WITHOUT OWNER REVIEW)
-- Resolves Claude PORTAL CONTRACT.md v3 checks #1 and #2 (25/25 contract alignment):
--   #1 Organiser-controlled featured & displayOrder come from idx.campaign (with optional multi-org portal overrides).
--   #2 Authorise an organisation/workspace once via voiceup_public_portal_workspaces so newly published eligible
--      campaigns appear automatically (requiring Published + active authorised workspace/campaign + strict
--      boolean campaign.publicDirectoryVisible = true). Campaign rows can explicitly exclude or override.
--   #3 Includes platform-owner-gated admin RPCs (no direct table writes by anon/authenticated).
--   #4 Adds heroImagePosition & block, and suppresses inline data: URIs from the directory list payload.

create table if not exists public.voiceup_public_portals (
  id text primary key,
  slug text not null unique,
  hostname text not null,
  display_name text not null,
  brand_name text not null default '',
  default_locale text not null default 'en' check (default_locale in ('en', 'hi', 'or')),
  fallback_root_campaign_slug text,
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voiceup_public_portals_slug_format check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$'),
  constraint voiceup_public_portals_hostname_nonempty check (btrim(hostname) <> '')
);

create unique index if not exists voiceup_public_portals_hostname_lower_uidx
  on public.voiceup_public_portals (lower(btrim(hostname)));

-- Organisation/workspace-level opt-in portal authorisation (authorise once; new eligible campaigns auto-appear).
create table if not exists public.voiceup_public_portal_workspaces (
  id uuid primary key default gen_random_uuid(),
  portal_id text not null references public.voiceup_public_portals(id) on delete cascade,
  workspace_id text not null,
  active boolean not null default false,
  authorized_by uuid,
  authorized_at timestamptz,
  revoked_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voiceup_public_portal_workspaces_unique unique (portal_id, workspace_id),
  constraint voiceup_public_portal_workspaces_ws_nonempty check (btrim(workspace_id) <> '')
);

create index if not exists voiceup_public_portal_workspaces_lookup_idx
  on public.voiceup_public_portal_workspaces (portal_id, workspace_id)
  where active = true and revoked_at is null;

-- Campaign-level opt-in membership, exclusion, or multi-org ordering override.
create table if not exists public.voiceup_public_portal_campaigns (
  id uuid primary key default gen_random_uuid(),
  portal_id text not null references public.voiceup_public_portals(id) on delete cascade,
  workspace_id text not null,
  campaign_id text not null,
  slug text not null,
  -- Explicit opt-in ONLY. Setting active=false or public_directory_visible=false or revoked_at!=null EXCLUDES
  -- the campaign even when its workspace is authorised.
  active boolean not null default false,
  public_directory_visible boolean not null default false,
  -- Optional multi-org override (NULL = respect organiser's campaign.featured / campaign.displayOrder).
  featured_override boolean,
  display_order_override integer,
  featured boolean not null default false,
  display_order integer not null default 100,
  authorized_by uuid,
  authorized_at timestamptz,
  revoked_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voiceup_public_portal_campaigns_unique unique (portal_id, workspace_id, campaign_id),
  constraint voiceup_public_portal_campaigns_slug_nonempty check (btrim(slug) <> '')
);

create index if not exists voiceup_public_portal_campaigns_lookup_idx
  on public.voiceup_public_portal_campaigns (portal_id, active, public_directory_visible, featured desc, display_order asc)
  where revoked_at is null;

-- Deny-by-default RLS on all three tables.
alter table public.voiceup_public_portals enable row level security;
alter table public.voiceup_public_portal_workspaces enable row level security;
alter table public.voiceup_public_portal_campaigns enable row level security;

revoke all privileges on table public.voiceup_public_portals from public, anon, authenticated, service_role;
revoke all privileges on table public.voiceup_public_portal_workspaces from public, anon, authenticated, service_role;
revoke all privileges on table public.voiceup_public_portal_campaigns from public, anon, authenticated, service_role;

grant select on table public.voiceup_public_portals to service_role;
grant select on table public.voiceup_public_portal_workspaces to service_role;
grant select on table public.voiceup_public_portal_campaigns to service_role;
grant insert, update, delete on table public.voiceup_public_portals to service_role;
grant insert, update, delete on table public.voiceup_public_portal_workspaces to service_role;
grant insert, update, delete on table public.voiceup_public_portal_campaigns to service_role;

-- Lists strictly eligible campaigns for a portal hostname.
-- Eligibility (ALL required simultaneously):
--   1. portal.active = true and hostname matches (case-insensitive, stripped www./trailing dot)
--   2. Authorised via active non-revoked voiceup_public_portal_workspaces row
--      OR active non-revoked voiceup_public_portal_campaigns row with public_directory_visible = true
--   3. NOT excluded by a campaign row with active = false OR public_directory_visible = false OR revoked_at IS NOT NULL
--   4. idx.status = 'Published'
--   5. Strict boolean idx.campaign->'publicDirectoryVisible' = true (missing/null/false/string ALWAYS denied)
-- Ordering uses organiser campaign.featured & campaign.displayOrder (with optional portal override).
create or replace function public.voiceup_list_public_portal_campaigns(p_hostname text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_host text := regexp_replace(regexp_replace(lower(btrim(coalesce(p_hostname, ''))), '^www\.', ''), '\.$', '');
  v_portal public.voiceup_public_portals%rowtype;
  v_campaigns jsonb;
begin
  if v_host = '' then
    return jsonb_build_object('portal', null, 'campaigns', '[]'::jsonb);
  end if;

  select *
    into v_portal
    from public.voiceup_public_portals
   where active = true
     and regexp_replace(lower(btrim(hostname)), '^www\.', '') = v_host
   limit 1;

  if not found then
    return jsonb_build_object('portal', null, 'campaigns', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(item.payload order by item.is_featured desc, item.ord asc, item.updated_at desc, item.slug asc), '[]'::jsonb)
    into v_campaigns
    from (
      select
        coalesce(
          mc.featured_override,
          case when jsonb_typeof(idx.campaign->'featured') = 'boolean' then (idx.campaign->>'featured')::boolean else null end,
          mc.featured,
          false
        ) as is_featured,
        coalesce(
          mc.display_order_override,
          case when jsonb_typeof(idx.campaign->'displayOrder') = 'number' then (idx.campaign->>'displayOrder')::integer else null end,
          mc.display_order,
          100
        ) as ord,
        idx.updated_at,
        idx.slug,
        jsonb_build_object(
          'campaignId', idx.campaign_id,
          'workspaceId', idx.workspace_id,
          'slug', idx.slug,
          'title', coalesce(idx.campaign->>'title', ''),
          'description', coalesce(idx.campaign->>'description', ''),
          'category', coalesce(idx.campaign->>'category', ''),
          'state', coalesce(idx.campaign->>'state', ''),
          'district', coalesce(idx.campaign->>'district', ''),
          'block', coalesce(idx.campaign->>'block', ''),
          'heroImage', case when coalesce(idx.campaign->>'heroImage', '') like 'data:%' then '' else coalesce(idx.campaign->>'heroImage', '') end,
          'heroImagePosition', coalesce(idx.campaign->>'heroImagePosition', 'center center'),
          'goal', idx.campaign->'goal',
          'startDate', coalesce(idx.campaign->>'startDate', ''),
          'endDate', coalesce(idx.campaign->>'endDate', ''),
          'localizedContent', idx.campaign->'localizedContent',
          'organizationName', coalesce(idx.organization->>'name', ''),
          'featured', coalesce(
            mc.featured_override,
            case when jsonb_typeof(idx.campaign->'featured') = 'boolean' then (idx.campaign->>'featured')::boolean else null end,
            mc.featured,
            false
          ),
          'displayOrder', coalesce(
            mc.display_order_override,
            case when jsonb_typeof(idx.campaign->'displayOrder') = 'number' then (idx.campaign->>'displayOrder')::integer else null end,
            mc.display_order,
            100
          ),
          'metrics', idx.metrics,
          'updatedAt', idx.updated_at
        ) as payload
      from public.voiceup_public_campaign_index idx
      left join public.voiceup_public_portal_workspaces mw
        on mw.portal_id = v_portal.id
       and mw.workspace_id = idx.workspace_id
       and mw.active = true
       and mw.revoked_at is null
      left join public.voiceup_public_portal_campaigns mc
        on mc.portal_id = v_portal.id
       and mc.workspace_id = idx.workspace_id
       and mc.campaign_id = idx.campaign_id
       and lower(btrim(mc.slug)) = lower(btrim(idx.slug))
      where idx.status = 'Published'
        and case
              when jsonb_typeof(idx.campaign->'publicDirectoryVisible') = 'boolean'
                then (idx.campaign->>'publicDirectoryVisible')::boolean
              else false
            end = true
        and (
          (mc.id is not null and mc.active = true and mc.revoked_at is null and mc.public_directory_visible = true)
          or (mw.id is not null and mc.id is null)
        )
    ) item;

  return jsonb_build_object(
    'portal', jsonb_build_object(
      'id', v_portal.id,
      'slug', v_portal.slug,
      'hostname', lower(btrim(v_portal.hostname)),
      'displayName', v_portal.display_name,
      'brandName', v_portal.brand_name,
      'defaultLocale', v_portal.default_locale,
      'fallbackRootCampaignSlug', v_portal.fallback_root_campaign_slug
    ),
    'campaigns', v_campaigns
  );
end;
$$;

-- Resolves a single campaign THROUGH a portal hostname using the identical opt-in/exclusion rule.
create or replace function public.voiceup_resolve_public_portal_campaign(p_hostname text, p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_host text := regexp_replace(regexp_replace(lower(btrim(coalesce(p_hostname, ''))), '^www\.', ''), '\.$', '');
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_portal public.voiceup_public_portals%rowtype;
  v_row record;
begin
  if v_host = '' or v_slug = '' then
    return null;
  end if;

  select *
    into v_portal
    from public.voiceup_public_portals
   where active = true
     and regexp_replace(lower(btrim(hostname)), '^www\.', '') = v_host
   limit 1;

  if not found then
    return null;
  end if;

  select
    idx.workspace_id,
    idx.campaign_id,
    idx.slug,
    idx.campaign,
    idx.organization,
    idx.authorities,
    idx.metrics,
    coalesce(
      mc.featured_override,
      case when jsonb_typeof(idx.campaign->'featured') = 'boolean' then (idx.campaign->>'featured')::boolean else null end,
      mc.featured,
      false
    ) as effective_featured,
    coalesce(
      mc.display_order_override,
      case when jsonb_typeof(idx.campaign->'displayOrder') = 'number' then (idx.campaign->>'displayOrder')::integer else null end,
      mc.display_order,
      100
    ) as effective_display_order
  into v_row
  from public.voiceup_public_campaign_index idx
  left join public.voiceup_public_portal_workspaces mw
    on mw.portal_id = v_portal.id
   and mw.workspace_id = idx.workspace_id
   and mw.active = true
   and mw.revoked_at is null
  left join public.voiceup_public_portal_campaigns mc
    on mc.portal_id = v_portal.id
   and mc.workspace_id = idx.workspace_id
   and mc.campaign_id = idx.campaign_id
   and lower(btrim(mc.slug)) = lower(btrim(idx.slug))
  where idx.status = 'Published'
    and lower(btrim(idx.slug)) = v_slug
    and case
          when jsonb_typeof(idx.campaign->'publicDirectoryVisible') = 'boolean'
            then (idx.campaign->>'publicDirectoryVisible')::boolean
          else false
        end = true
    and (
      (mc.id is not null and mc.active = true and mc.revoked_at is null and mc.public_directory_visible = true)
      or (mw.id is not null and mc.id is null)
    )
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'portal', jsonb_build_object(
      'id', v_portal.id,
      'slug', v_portal.slug,
      'hostname', lower(btrim(v_portal.hostname)),
      'displayName', v_portal.display_name,
      'brandName', v_portal.brand_name,
      'defaultLocale', v_portal.default_locale,
      'fallbackRootCampaignSlug', v_portal.fallback_root_campaign_slug
    ),
    'campaign', jsonb_build_object(
      'workspaceId', v_row.workspace_id,
      'campaignId', v_row.campaign_id,
      'slug', v_row.slug,
      'campaign', v_row.campaign,
      'organization', v_row.organization,
      'authorities', v_row.authorities,
      'metrics', v_row.metrics,
      'featured', v_row.effective_featured,
      'displayOrder', v_row.effective_display_order,
      'customLocations', '[]'::jsonb
    )
  );
end;
$$;

-- Additive aggregate summary across ONLY eligible portal campaigns (counts only, zero PII).
create or replace function public.voiceup_read_public_portal_participation_summary(p_hostname text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_host text := regexp_replace(regexp_replace(lower(btrim(coalesce(p_hostname, ''))), '^www\.', ''), '\.$', '');
  v_portal_id text;
  v_campaign_count integer := 0;
  v_total_participations bigint := 0;
  v_unique_supporters bigint := 0;
begin
  select id into v_portal_id
    from public.voiceup_public_portals
   where active = true
     and regexp_replace(lower(btrim(hostname)), '^www\.', '') = v_host
   limit 1;

  if v_portal_id is null then
    return jsonb_build_object('portalCampaignCount', 0, 'totalParticipations', 0, 'uniqueSupporters', 0);
  end if;

  with eligible as (
    select idx.workspace_id, idx.campaign_id, idx.metrics
      from public.voiceup_public_campaign_index idx
      left join public.voiceup_public_portal_workspaces mw
        on mw.portal_id = v_portal_id
       and mw.workspace_id = idx.workspace_id
       and mw.active = true
       and mw.revoked_at is null
      left join public.voiceup_public_portal_campaigns mc
        on mc.portal_id = v_portal_id
       and mc.workspace_id = idx.workspace_id
       and mc.campaign_id = idx.campaign_id
       and lower(btrim(mc.slug)) = lower(btrim(idx.slug))
     where idx.status = 'Published'
       and case
             when jsonb_typeof(idx.campaign->'publicDirectoryVisible') = 'boolean'
               then (idx.campaign->>'publicDirectoryVisible')::boolean
             else false
           end = true
       and (
         (mc.id is not null and mc.active = true and mc.revoked_at is null and mc.public_directory_visible = true)
         or (mw.id is not null and mc.id is null)
       )
  )
  select
    count(*)::integer,
    coalesce(sum(coalesce((metrics->>'total')::bigint, 0)), 0)
  into v_campaign_count, v_total_participations
  from eligible;

  with eligible as (
    select idx.workspace_id, idx.campaign_id
      from public.voiceup_public_campaign_index idx
      left join public.voiceup_public_portal_workspaces mw
        on mw.portal_id = v_portal_id
       and mw.workspace_id = idx.workspace_id
       and mw.active = true
       and mw.revoked_at is null
      left join public.voiceup_public_portal_campaigns mc
        on mc.portal_id = v_portal_id
       and mc.workspace_id = idx.workspace_id
       and mc.campaign_id = idx.campaign_id
       and lower(btrim(mc.slug)) = lower(btrim(idx.slug))
     where idx.status = 'Published'
       and case
             when jsonb_typeof(idx.campaign->'publicDirectoryVisible') = 'boolean'
               then (idx.campaign->>'publicDirectoryVisible')::boolean
             else false
           end = true
       and (
         (mc.id is not null and mc.active = true and mc.revoked_at is null and mc.public_directory_visible = true)
         or (mw.id is not null and mc.id is null)
       )
  ),
  supporters as (
    select distinct
      coalesce(
        nullif(btrim(s->>'canonicalPhone'), ''),
        nullif(regexp_replace(coalesce(s->>'phone', ''), '\D', '', 'g'), ''),
        nullif(lower(btrim(coalesce(s->>'email', ''))), ''),
        e.workspace_id || ':' || coalesce(s->>'id', '')
      ) as identity_key
    from eligible e
    join public.voiceup_workspaces w on w.id = e.workspace_id
    cross join lateral jsonb_array_elements(coalesce(w.data->'signers', '[]'::jsonb)) s
    where s->>'campaignId' = e.campaign_id
      and coalesce(s->>'status', '') <> 'rejected'
  )
  select count(*) into v_unique_supporters from supporters;

  return jsonb_build_object(
    'portalCampaignCount', v_campaign_count,
    'totalParticipations', v_total_participations,
    'uniqueSupporters', v_unique_supporters
  );
end;
$$;

-- Platform-owner-only portal management RPCs (service_role invocation only).
create or replace function public.voiceup_admin_upsert_public_portal(
  p_id text,
  p_slug text,
  p_hostname text,
  p_display_name text,
  p_brand_name text default '',
  p_default_locale text default 'en',
  p_fallback_root_campaign_slug text default null,
  p_active boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.voiceup_public_portals%rowtype;
begin
  insert into public.voiceup_public_portals (
    id, slug, hostname, display_name, brand_name, default_locale, fallback_root_campaign_slug, active, updated_at
  ) values (
    btrim(p_id),
    lower(btrim(p_slug)),
    regexp_replace(regexp_replace(lower(btrim(p_hostname)), '^www\.', ''), '\.$', ''),
    btrim(p_display_name),
    btrim(coalesce(p_brand_name, '')),
    p_default_locale,
    nullif(lower(btrim(coalesce(p_fallback_root_campaign_slug, ''))), ''),
    coalesce(p_active, false),
    now()
  )
  on conflict (id) do update set
    slug = excluded.slug,
    hostname = excluded.hostname,
    display_name = excluded.display_name,
    brand_name = excluded.brand_name,
    default_locale = excluded.default_locale,
    fallback_root_campaign_slug = excluded.fallback_root_campaign_slug,
    active = excluded.active,
    updated_at = now()
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.voiceup_admin_set_portal_workspace(
  p_portal_id text,
  p_workspace_id text,
  p_active boolean,
  p_actor_user_id uuid default null,
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.voiceup_public_portal_workspaces%rowtype;
begin
  insert into public.voiceup_public_portal_workspaces (
    portal_id, workspace_id, active, authorized_by, authorized_at, revoked_at, notes, updated_at
  ) values (
    btrim(p_portal_id),
    btrim(p_workspace_id),
    coalesce(p_active, false),
    p_actor_user_id,
    case when coalesce(p_active, false) then now() else null end,
    case when coalesce(p_active, false) then null else now() end,
    coalesce(p_notes, ''),
    now()
  )
  on conflict (portal_id, workspace_id) do update set
    active = excluded.active,
    authorized_by = coalesce(excluded.authorized_by, voiceup_public_portal_workspaces.authorized_by),
    authorized_at = case when excluded.active then now() else voiceup_public_portal_workspaces.authorized_at end,
    revoked_at = case when excluded.active then null else now() end,
    notes = excluded.notes,
    updated_at = now()
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.voiceup_admin_set_portal_campaign_override(
  p_portal_id text,
  p_workspace_id text,
  p_campaign_id text,
  p_slug text,
  p_active boolean,
  p_public_directory_visible boolean,
  p_featured_override boolean default null,
  p_display_order_override integer default null,
  p_actor_user_id uuid default null,
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.voiceup_public_portal_campaigns%rowtype;
begin
  insert into public.voiceup_public_portal_campaigns (
    portal_id, workspace_id, campaign_id, slug, active, public_directory_visible,
    featured_override, display_order_override, authorized_by, authorized_at, revoked_at, notes, updated_at
  ) values (
    btrim(p_portal_id),
    btrim(p_workspace_id),
    btrim(p_campaign_id),
    lower(btrim(p_slug)),
    coalesce(p_active, false),
    coalesce(p_public_directory_visible, false),
    p_featured_override,
    p_display_order_override,
    p_actor_user_id,
    case when coalesce(p_active, false) then now() else null end,
    case when coalesce(p_active, false) then null else now() end,
    coalesce(p_notes, ''),
    now()
  )
  on conflict (portal_id, workspace_id, campaign_id) do update set
    slug = excluded.slug,
    active = excluded.active,
    public_directory_visible = excluded.public_directory_visible,
    featured_override = excluded.featured_override,
    display_order_override = excluded.display_order_override,
    authorized_by = coalesce(excluded.authorized_by, voiceup_public_portal_campaigns.authorized_by),
    authorized_at = case when excluded.active then now() else voiceup_public_portal_campaigns.authorized_at end,
    revoked_at = case when excluded.active then null else now() end,
    notes = excluded.notes,
    updated_at = now()
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.voiceup_list_public_portal_campaigns(text) from public, anon, authenticated;
revoke all on function public.voiceup_resolve_public_portal_campaign(text, text) from public, anon, authenticated;
revoke all on function public.voiceup_read_public_portal_participation_summary(text) from public, anon, authenticated;
revoke all on function public.voiceup_admin_upsert_public_portal(text, text, text, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.voiceup_admin_set_portal_workspace(text, text, boolean, uuid, text) from public, anon, authenticated;
revoke all on function public.voiceup_admin_set_portal_campaign_override(text, text, text, text, boolean, boolean, boolean, integer, uuid, text) from public, anon, authenticated;

grant execute on function public.voiceup_list_public_portal_campaigns(text) to service_role;
grant execute on function public.voiceup_resolve_public_portal_campaign(text, text) to service_role;
grant execute on function public.voiceup_read_public_portal_participation_summary(text) to service_role;
grant execute on function public.voiceup_admin_upsert_public_portal(text, text, text, text, text, text, text, boolean) to service_role;
grant execute on function public.voiceup_admin_set_portal_workspace(text, text, boolean, uuid, text) to service_role;
grant execute on function public.voiceup_admin_set_portal_campaign_override(text, text, text, text, boolean, boolean, boolean, integer, uuid, text) to service_role;
