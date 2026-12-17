// Shared schema for paper-participant lifecycle tests (PGlite and native PostgreSQL). See fcPaperParticipantLifecycle.test.mjs.
import { readFileSync } from "node:fs";
import { extractFunction } from "./pncDbFixture.mjs";
export const U = ["00000000-0000-0000-0000-0000000000d1", "00000000-0000-0000-0000-0000000000d2", "00000000-0000-0000-0000-0000000000d3"];
export const MIG = "20261216110000_fc_paper_participant_rewards_and_certificates.sql";
const read = (f) => readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), "utf8");
function tableDdl(file, name) {
  const sql = read(file);
  const m = sql.search(new RegExp(`create table (if not exists )?public\\.${name} \\(`, "i"));
  if (m < 0) throw new Error(name);
  return sql.slice(m, sql.indexOf("\n);", m) + 3).replace(/ references [a-z_.]+\([a-z_]+\)( on delete (cascade|set null|restrict))?/gi, "");
}
export async function setupPaperLifecycle(fx, { gp = true, certs = true, awardsEnabledAt = "2020-01-01", migrate = true } = {}) {
  const { db } = fx;
  await db.exec("CREATE SCHEMA IF NOT EXISTS extensions; CREATE OR REPLACE FUNCTION extensions.digest(bytea, text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT public.digest($1, $2) $$");
  await db.exec("ALTER TABLE public.voiceup_scan_supporters ADD COLUMN IF NOT EXISTS normalized_name text");
  await db.exec("DROP TABLE IF EXISTS public.voiceup_supporter_accounts CASCADE");
  await db.exec(`CREATE TABLE public.voiceup_supporter_account_claim_grants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id text, campaign_id text, supporter_id text, claim_kind text, signing_proof_hash text);
    CREATE TABLE public.voiceup_signing_creation_provenance (workspace_id text, campaign_id text, supporter_id text, completed_signing_hash text);`);
  await db.exec(tableDdl("20261025010000_supporter_account_claim_grants.sql", "voiceup_supporter_accounts"));
  await db.exec(read("20261116008000_gaupoints_foundation.sql").match(/create or replace function public\.voiceup_gp_sha256_hex[\s\S]*?\$function\$;/i)[0]);
  await db.exec(tableDdl("20261116008000_gaupoints_foundation.sql", "voiceup_gp_wallets"));
  await db.exec(tableDdl("20261116008000_gaupoints_foundation.sql", "voiceup_gp_ledger"));
  await db.exec(tableDdl("20261116009000_gaupoints_campaign_configuration.sql", "voiceup_gp_campaign_configuration"));
  await db.exec("DROP TABLE IF EXISTS public.voiceup_participation_certificates CASCADE; DROP TABLE IF EXISTS public.voiceup_campaign_certificate_settings CASCADE");
  for (const t of ["voiceup_campaign_certificate_settings", "voiceup_campaign_certificate_templates", "voiceup_participation_certificates", "voiceup_certificate_audit"])
    await db.exec(tableDdl("20261105010000_campaign_participation_certificates.sql", t));
  await db.exec(extractFunction("20261105010000_campaign_participation_certificates", "voiceup_issue_owned_participation_certificate"));
  // the ORIGINAL claim guard (latest definition) and its trigger
  const g = read("20261119040000_campaign_phone_integrity.sql");
  await db.exec(g.slice(g.indexOf("CREATE OR REPLACE FUNCTION public.voiceup_guard_supporter_account_claim()"), g.indexOf("REVOKE ALL ON FUNCTION public.voiceup_guard_supporter_account_claim()")));
  await db.exec("CREATE TRIGGER voiceup_guard_supporter_account_claim BEFORE INSERT OR UPDATE OF claim_grant_id ON public.voiceup_supporter_accounts FOR EACH ROW EXECUTE FUNCTION public.voiceup_guard_supporter_account_claim()");
  for (const u of U) await db.query("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [u, `${u.slice(-2)}@e.test`]);
  await db.query(`INSERT INTO public.voiceup_workspaces (id,data) VALUES ('w', $1)`, [JSON.stringify({ campaigns: [{ id: "c", title: "Gau Samman" }], signers: [] })]);
  if (gp) await db.query("INSERT INTO public.voiceup_gp_campaign_configuration (workspace_id,campaign_id,enabled,awards_enabled_at,verified_signing_points) VALUES ('w','c',true,$1,500)", [awardsEnabledAt]);
  if (certs) {
    await db.query("INSERT INTO public.voiceup_campaign_certificate_settings (workspace_id,campaign_id,campaign_slug,certificates_enabled,artwork_url) VALUES ('w','c','gau',true,'https://x/a.png')");
    await db.query("INSERT INTO public.voiceup_campaign_certificate_templates (workspace_id,campaign_id,configuration_version,campaign_slug,certificates_enabled,artwork_url,wording,issuer,placement) VALUES ('w','c',1,'gau',true,'https://x/a.png','{}','{}','{}')");
  }
  if (migrate) await db.exec(read(MIG));
  return fx;
}
