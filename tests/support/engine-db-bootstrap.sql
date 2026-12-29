-- Minimal stand-ins for the Supabase and Business OS objects the Engine platform migration depends on. The REAL
-- definitions of voiceup_application_admin_assignments and voiceup_engine_applications are loaded from the repository's
-- migrations by tests/support/engineDb.mjs; the Engine migrations themselves are applied verbatim.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- Reproduce Supabase default grants: every new public function and table is reachable by the API roles until revoked.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
CREATE SCHEMA auth; CREATE SCHEMA extensions;
GRANT USAGE ON SCHEMA auth, extensions TO anon, authenticated, service_role;
CREATE EXTENSION pgcrypto SCHEMA extensions;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz DEFAULT now(), phone text, phone_confirmed_at timestamptz, deleted_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
GRANT EXECUTE ON FUNCTION auth.uid(), auth.role() TO anon, authenticated, service_role;

CREATE TABLE public.voiceup_workspaces (id text PRIMARY KEY, data jsonb NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.voiceup_workspace_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  active boolean NOT NULL DEFAULT true,
  role text NOT NULL CHECK (role IN ('platform_owner', 'workspace_admin', 'campaign_admin', 'field_officer', 'viewer')),
  UNIQUE (workspace_id, user_id));
CREATE TABLE public.organization_members (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, email text, role text);
CREATE TABLE public.voiceup_accounts (
  account_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')));
-- Stand-in for the one function that writes workspaces. The real one, with its registry, history and triggers, is used by
-- tests/manual/engine-own-workspace-chain.mjs; here only what Engine relies on: a new row, refused when it exists or has no organisation.
CREATE FUNCTION public.voiceup_commit_workspace_state_v2(p_workspace_id text, p_expected_updated_at timestamptz, p_base_state jsonb, p_next_state jsonb, p_public_rows jsonb,
  p_allow_create boolean DEFAULT false, p_actor_user_id uuid DEFAULT null, p_change_source text DEFAULT 'workspace_save') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF nullif(btrim(p_next_state #>> '{organization,id}'), '') IS NULL THEN RAISE EXCEPTION 'workspace_state_invalid'; END IF;
  IF NOT p_allow_create OR p_base_state <> '{}'::jsonb OR p_expected_updated_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.voiceup_workspaces WHERE id = p_workspace_id) THEN RAISE EXCEPTION 'workspace_state_conflict'; END IF;
  INSERT INTO public.voiceup_workspaces (id, data) VALUES (p_workspace_id, p_next_state);
  RETURN p_next_state;
END $$;
REVOKE ALL ON FUNCTION public.voiceup_commit_workspace_state_v2(text, timestamptz, jsonb, jsonb, jsonb, boolean, uuid, text) FROM PUBLIC, anon, authenticated;
