// supabase-schema.sql and every migration of this repository, in order, in an in-memory PGlite database (PGLITE_DIR, see pncDbFixture.mjs).
// The Supabase parts around it (auth, storage, roles) are stand-ins with the same names. Never touches Supabase or any network database.
import fs from "node:fs";
import { loadPglite } from "./pncDbFixture.mjs";

const root = new URL("../../supabase/", import.meta.url), migrations = new URL("migrations/", root);
const bootstrap = `create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_admin nologin; create role supabase_auth_admin nologin; create role authenticator nologin; create role supabase_storage_admin nologin;
create schema auth; create schema storage; create schema extensions; create schema vault; create extension if not exists pgcrypto with schema extensions;
create table auth.users(id uuid primary key default gen_random_uuid(), instance_id uuid, aud text, role text, email text, phone text, encrypted_password text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, confirmed_at timestamptz, last_sign_in_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}', is_anonymous boolean default false, banned_until timestamptz, deleted_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now(), is_sso_user boolean default false, email_change text default '', phone_change text default '', invited_at timestamptz);
create table auth.identities(id uuid primary key default gen_random_uuid(), provider_id text, user_id uuid references auth.users(id) on delete cascade, identity_data jsonb default '{}', provider text, email text, last_sign_in_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
create table auth.sessions(id uuid primary key, user_id uuid, created_at timestamptz default now(), updated_at timestamptz, not_after timestamptz, aal text, factor_id uuid, refreshed_at timestamp, user_agent text, ip inet);
create table auth.refresh_tokens(id bigserial primary key, token text, user_id text, revoked boolean, session_id uuid, created_at timestamptz, updated_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(coalesce(current_setting('request.jwt.claim.sub',true),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')),'')::uuid$$;
create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role'))$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.email() returns text language sql stable as $$select auth.jwt()->>'email'$$;
create table storage.buckets(id text primary key, name text, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now(), avif_autodetection boolean default false, owner_id text);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, user_metadata jsonb, version text, path_tokens text[], created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now()); alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
create function storage.filename(name text) returns text language sql immutable as $$select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)]$$;
create function storage.extension(name text) returns text language sql immutable as $$select reverse(split_part(reverse(name),'.',1))$$;
create publication supabase_realtime; grant usage on schema public,auth,storage,extensions to anon,authenticated,service_role; alter default privileges in schema public grant all on tables to anon,authenticated,service_role; alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key, statements text[], name text);
set search_path=public,extensions;`;

/** Raw replay is the default. Rehearsal adaptations are opt-in and reported in `adaptations`.
 * `p01` may supply the recovered DEV SQL and its source; no substitute guard is provided.
 * `native` is a client of a throwaway native PostgreSQL (nativePg.mjs) to use instead of PGlite.
 * `before(version, db)` runs just before the migration with that version. */
export async function startFullChain({ before, rehearsal = false, p01, native } = {}) {
  if (p01 && (!rehearsal || typeof p01.sql !== "string" || !p01.sql.trim() || typeof p01.source !== "string" || !p01.source.trim())) throw new Error("P01 requires rehearsal mode, recovered SQL, and its source");
  const lib = native ? null : await loadPglite(); if (!lib && !native) return null;
  const db = native ? { exec: (sql) => native.query(sql), query: (sql, args) => native.query(sql, args) } : new lib.PGlite({ extensions: { pgcrypto: lib.pgcrypto } }), notApplied = [], adaptations = [];
  const run = async (name, sql) => { try { await db.exec("reset role; set search_path=public,extensions;"); await db.exec(sql); return true; } catch (error) { await db.exec("rollback").catch(() => {}); notApplied.push({ name, message: String(error.message) }); return false; } };
  await db.exec(bootstrap);
  await run("supabase-schema.sql", fs.readFileSync(new URL("../../supabase-schema.sql", import.meta.url), "utf8"));
  for (const file of fs.readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    const version = file.split("_")[0]; await before?.(version, db);
    let sql = fs.readFileSync(new URL(file, migrations), "utf8");
    if (rehearsal && version === "20261125020000") {
      // The baseline creates an empty, different version of this table. Let the migration create its own definition.
      const existing = await db.query("select exists(select 1 from public.voiceup_customer_sessions) as populated");
      if (existing.rows[0].populated) {
        throw new Error("Rehearsal refuses to remove populated customer sessions");
      }
      await db.exec("drop table public.voiceup_customer_sessions");
      adaptations.push({ version, detail: "Removed baseline customer sessions table before replay; restore its baseline index after success" });
    }
    if (rehearsal && version === "20261125042000" && p01) {
      const { createHash } = await import("node:crypto");
      await db.exec(p01.sql);
      adaptations.push({ version, detail: "Loaded supplied recovered DEV P01", source: p01.source, sha256: createHash("sha256").update(p01.sql).digest("hex") });
    }
    if (rehearsal && version === "20261209010000") {
      const digest = sql.match(/(?<![\w.])digest\(/g) ?? [], random = sql.match(/(?<![\w.])gen_random_bytes\(/g) ?? [];
      if (digest.length !== 6 || random.length !== 2) throw new Error("CP1 pgcrypto calls changed; review rehearsal adaptation");
      sql = sql.replace(/(?<![\w.])(digest|gen_random_bytes)\(/g, "extensions.$1(");
      adaptations.push({ version, detail: "Qualified six digest and two gen_random_bytes calls with extensions" });
    }
    if (await run(file, sql)) {
      if (rehearsal && version === "20261125020000") await db.exec("create index voiceup_customer_sessions_mobile_hash_idx on public.voiceup_customer_sessions (mobile_hash, created_at desc)");
      await db.query("insert into supabase_migrations.schema_migrations values ($1, null, $2) on conflict do nothing", [version, file.slice(15, -4)]);
    }
  }
  await db.exec("reset role; set search_path=public,extensions;");
  const all = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async (role, sub, sql, args = []) => {
    await db.exec(`reset role; set request.jwt.claim.sub = '${sub ?? ""}'; set request.jwt.claim.role = '${role}'; set role ${role};`);
    try { return await all(sql, args); } finally { await db.exec("reset role; reset request.jwt.claim.sub; reset request.jwt.claim.role;"); }
  };
  return { db, all, as, notApplied, adaptations, file: (path) => fs.readFileSync(new URL(path, root), "utf8") };
}
