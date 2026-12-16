-- Minimal stand-ins for the objects the participant-services migrations depend on. The REAL definitions of the
-- jurisdiction functions, the claim function and the dashboard are loaded from the repository's migrations, not re-typed.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- Reproduce Supabase default function grants: every new public function is executable by all three API roles until revoked.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
CREATE SCHEMA auth; CREATE SCHEMA extensions;
GRANT USAGE ON SCHEMA auth, extensions TO anon, authenticated, service_role;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb, deleted_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
GRANT EXECUTE ON FUNCTION auth.uid(), auth.role() TO anon, authenticated, service_role;

CREATE TABLE public.voiceup_workspaces (id text PRIMARY KEY, data jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.voiceup_accounts (account_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), auth_user_id uuid, status text DEFAULT 'active', referrer_account_id uuid);
CREATE TABLE public.voiceup_account_identifiers (account_id uuid, identifier_kind text, normalized_value text, active boolean DEFAULT true, verified_at timestamptz);
CREATE TABLE public.voiceup_scan_review_items (
  review_item_id text PRIMARY KEY, workspace_id text, campaign_id text, approval_key text, raw_fields jsonb DEFAULT '{}',
  review_payload jsonb DEFAULT '{}', status text DEFAULT 'approved', version int DEFAULT 1, supporter_id text);
CREATE TABLE public.voiceup_scan_supporters (
  supporter_id text PRIMARY KEY, workspace_id text NOT NULL, campaign_id text NOT NULL,
  review_item_id text REFERENCES public.voiceup_scan_review_items(review_item_id), source_row_fingerprint text,
  normalized_email text, normalized_phone text, raw_fields jsonb DEFAULT '{}', supporter_payload jsonb DEFAULT '{}', created_at timestamptz DEFAULT now());
CREATE TABLE public.voiceup_account_supporter_links (
  link_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid, workspace_id text, campaign_id text, supporter_id text,
  historical_campaign_slug text, linked_by_auth_user_id uuid,
  UNIQUE (workspace_id, campaign_id, supporter_id), UNIQUE (account_id, workspace_id, campaign_id));
CREATE TABLE public.voiceup_supporter_accounts (workspace_id text, campaign_id text, supporter_id text, auth_user_id uuid);
CREATE TABLE public.voiceup_paper_supporter_activation_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL REFERENCES public.voiceup_scan_supporters(supporter_id) ON DELETE CASCADE,
  approval_key text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  recognized_account_id uuid REFERENCES public.voiceup_accounts(account_id) ON DELETE SET NULL,
  recognized_auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  already_linked boolean NOT NULL DEFAULT false,
  requires_resigning boolean NOT NULL DEFAULT false CHECK (requires_resigning = false),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'claimed', 'existing_account_recognized', 'expired', 'revoked')),
  expires_at timestamptz NOT NULL, claimed_at timestamptz,
  claimed_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, campaign_id, supporter_id));
CREATE TABLE public.voiceup_field_collection_communication_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL REFERENCES public.voiceup_scan_supporters(supporter_id) ON DELETE CASCADE,
  review_item_id text NOT NULL REFERENCES public.voiceup_scan_review_items(review_item_id) ON DELETE CASCADE,
  approval_key text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  template_key text NOT NULL DEFAULT 'paper_support_confirmation',
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi', 'or')),
  destination_masked text NOT NULL, destination_hash text,
  activation_grant_id uuid REFERENCES public.voiceup_paper_supporter_activation_grants(id) ON DELETE SET NULL,
  existing_account_recognized boolean NOT NULL DEFAULT false,
  existing_account_id uuid REFERENCES public.voiceup_accounts(account_id) ON DELETE SET NULL,
  consent_version text NOT NULL, provider_ready boolean NOT NULL DEFAULT false,
  rendered_subject text, rendered_preview text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','blocked_no_consent','blocked_provider_disabled','blocked_invalid_destination','sending','sent','delivered','failed','suppressed','cancelled')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  next_attempt_at timestamptz, last_error_code text, last_error_message text, provider_message_id text,
  idempotency_key text NOT NULL UNIQUE, created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz,
  UNIQUE (workspace_id, campaign_id, supporter_id, channel, template_key));
CREATE TABLE public.voiceup_field_collection_audit (
  id bigserial PRIMARY KEY, actor_user_id uuid, workspace_id text, campaign_id text, review_item_id text, supporter_id text,
  approval_key text, source_row_fingerprint text, result_code text, audit_payload jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE public.voiceup_field_collection_batches (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
CREATE FUNCTION public.voiceup_organise_path_contains(text[], text[]) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT $1 @> $2 $$;

CREATE TABLE public.workspace_resource_members (workspace_id text, application_key text, resource_type text, resource_id text, user_id uuid, active boolean DEFAULT true, revoked_at timestamptz, cp2_jurisdiction jsonb, cp2_expires_at timestamptz);
CREATE TABLE public.voiceup_role_assignments (workspace_id text, tenant_id text, campaign_id text, account_id uuid, status text DEFAULT 'active', role_id text, jurisdiction_path text[]);
CREATE TABLE public.voiceup_coordinators (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id text, auth_user_id uuid, status text DEFAULT 'active', role text, geography_id uuid, deleted_at timestamptz);
CREATE TABLE public.voiceup_coordinator_campaigns (coordinator_id uuid, workspace_id text, campaign_id text, active boolean DEFAULT true);
CREATE TABLE public.voiceup_coordinator_geographies (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id text, level text, normalized_name text, path text[], active boolean DEFAULT true);
CREATE TABLE public.stub_campaign_roles (user_id uuid, workspace_id text, campaign_id text, role text);

CREATE FUNCTION public.voiceup_cp2_campaign_role(p_ws text, p_campaign text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT role FROM public.stub_campaign_roles WHERE user_id = auth.uid() AND workspace_id = p_ws AND campaign_id = p_campaign LIMIT 1 $$;
CREATE FUNCTION public.voiceup_cp2_jurisdiction_covers(p_j jsonb, p_loc jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(coalesce(p_j ->> 'state','')) = lower(coalesce(p_loc ->> 'labelSnapshot','')) $$;
CREATE FUNCTION public.voiceup_normalize_public_phone(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN regexp_replace(coalesce(p,''), '[^0-9]', '', 'g') ~ '^[0-9]{10}$' THEN '+91' || regexp_replace(p, '[^0-9]', '', 'g')
              WHEN regexp_replace(coalesce(p,''), '[^0-9]', '', 'g') ~ '^[0-9]{11,15}$' THEN '+' || regexp_replace(p, '[^0-9]', '', 'g') END $$;
CREATE FUNCTION public.voiceup_normalize_universal_identifier(kind text, p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN kind = 'email' AND lower(btrim(coalesce(p,''))) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN lower(btrim(p)) END $$;
CREATE FUNCTION public.voiceup_identity_key(ns text, parts text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(digest(ns || '|' || array_to_string(parts, '|'), 'sha256'), 'hex') $$;
CREATE FUNCTION public.voiceup_recognize_existing_supporter_account(a text, b text, c text, d text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION public.voiceup_is_excluded_personal_email(text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.voiceup_is_excluded_personal_email(text, jsonb, uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
