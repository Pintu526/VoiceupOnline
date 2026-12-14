BEGIN;

-- Product-level admission only; no workspace or customer-data privileges.
-- Identity is the existing Supabase Auth user UUID, not a browser role claim.
create table public.voiceup_application_admin_assignments (
  account_id uuid not null references auth.users(id) on delete cascade,
  application_id text not null check (application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  role text not null default 'application_admin' check (role = 'application_admin'),
  status text not null default 'inactive' check (status in ('active', 'inactive', 'revoked')),
  expires_at timestamptz check (expires_at is null or isfinite(expires_at)),
  created_at timestamptz not null default now(),
  primary key (account_id, application_id)
);

alter table public.voiceup_application_admin_assignments enable row level security;
alter table public.voiceup_application_admin_assignments force row level security;
revoke all on table public.voiceup_application_admin_assignments from public, anon, authenticated, service_role;
-- No browser policies and no assignment-management API in this increment.
-- Trusted server may read assignments; mutation remains database-owner-only.
grant select on table public.voiceup_application_admin_assignments to service_role;

COMMIT;
