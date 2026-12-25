import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("IR-01 migration uses non-blocking advisory lock, NOWAIT, and bounded timeouts returning 40001", () => {
  const sql = read("supabase/migrations/20261225050000_ir01_campaign_studio_bounded_conflict.sql");
  for (const fn of ["voiceup_campaign_studio_editor_save", "voiceup_campaign_studio_editor_publish"]) {
    assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}`));
  }
  assert.equal((sql.match(/pg_try_advisory_xact_lock/g) ?? []).length, 2);
  assert.doesNotMatch(sql, /perform pg_advisory_xact_lock/);
  assert.equal((sql.match(/for update nowait/g) ?? []).length, 2);
  assert.equal((sql.match(/set_config\('lock_timeout', '3s', true\)/g) ?? []).length, 2);
  assert.equal((sql.match(/set_config\('statement_timeout', '10s', true\)/g) ?? []).length, 2);
  assert.equal((sql.match(/when lock_not_available or query_canceled then/g) ?? []).length, 2);
  const editor = read("src/pages/app/CampaignStudioRevisionEditor.tsx");
  assert.match(editor, /campaign_studio_stale\|campaign_studio_projection_conflict\|lock_not_available\|lock timeout\|504/);
  const pt409 = read("supabase/migrations/20261225060000_ir01_postgrest_pt409_conflict.sql");
  assert.match(pt409, /PT409/);
  assert.match(pt409, /voiceup_campaign_studio_editor_save/);
  assert.match(pt409, /voiceup_campaign_studio_editor_publish/);
  assert.match(pt409, /voiceup_campaign_studio_editor_preview/);
});

test("IR-04 preserves read-only historical individual appeal snapshots when live authority is removed or pending", () => {
  const consent = read("src/components/IndividualAppealConsent.tsx");
  assert.match(consent, /readOnly\?: boolean/);
  assert.match(consent, /\{!readOnly && loaded && !active && <>/);
  const pub = read("src/pages/PublicCampaignPage.tsx");
  assert.match(pub, /import \{ IndividualAppealConsent \} from "\.\.\/components\/IndividualAppealConsent";/);
  assert.match(pub, /import \{ individualLetterConsentVersion \} from "\.\.\/businessOs\/individualAppealConsent\.ts";/);
  assert.match(pub, /isBackendConfigured && ownedCampaignSignature && \([\s\S]*?<IndividualAppealConsent[\s\S]*?readOnly/);
});

test("IR-12 streams original private evidence with per-retrieval authorization and shortens preview signed URL TTLs to 60s", () => {
  const edge = read("supabase/functions/voiceup-field-collection/index.ts");
  assert.match(edge, /if \(action === "download_authorized_document"\)/);
  assert.match(edge, /voiceup_fc_authorize_document_download_v1/);
  assert.match(edge, /"Cache-Control": "private, no-store, max-age=0"/);
  assert.match(edge, /"X-Content-Type-Options": "nosniff"/);
  assert.doesNotMatch(edge, /createSignedUrl\([^)]*,\s*(?:120|300)\b/);
  const client = read("src/fieldCollection/portalClient.ts");
  assert.match(client, /export async function downloadFieldCollectionDocument/);
  assert.match(client, /action: "download_authorized_document"/);
  const panel = read("src/fieldCollection/DocumentArchivePanel.tsx");
  assert.match(panel, /downloadFieldCollectionDocument\(/);
  assert.doesNotMatch(panel, /getFieldCollectionDocumentDownloadUrl/);
});
