# GSAA public uploader - Development deployment and Production promotion (prepared 2026-12-17)

Nothing here has been executed against a hosted project. No commit, push or deployment was made.

## 1. Exact migration dependencies (verified by `public_uploader_dev_verification.sql`)
`20261217010000_fc_public_uploader_access.sql` then `20261217020000_fc_public_uploader_hardening.sql` (apply together, in order).
They do NOT depend on 20261216090000 / 100000 / 110000 (no shared engines are touched), so they can ship alone.
Required to already exist in the target: tables `voiceup_field_collection_assignments`, `_batches` (with `location_reference`),
`_sheets`, `_source_documents`, `voiceup_campaign_identity_registry`, `voiceup_public_campaign_index`; functions
`voiceup_fc_actor_authorization`, `voiceup_organise_path_contains`. The verification preflight fails loudly if any is missing
(this is the check that a target WITHOUT the Field Collection baseline cannot pass - relevant for Production).

## 2. Development (project ravweavcfrpiykfgtmbf) - no blanket push
1. Read-only: `supabase/verification/public_uploader_dev_verification_sql_editor.sql` in the SQL Editor.
   Expect `PUBLIC UPLOADER VERIFICATION PASSED - nothing kept` (it applies both files in one transaction and rolls back).
2. Apply (SQL Editor, paste each file once, in order): `20261217010000_...sql`, then `20261217020000_...sql`.
3. Record them in the ledger WITHOUT pushing anything else (`db push` would also push the other 3 pending package migrations):
   `npx supabase migration repair --status applied 20261217010000 20261217020000 --linked`
4. Edge Function (adds `get_document_download_url`; requires step 2 first):
   `npx supabase functions deploy voiceup-field-collection --project-ref ravweavcfrpiykfgtmbf`
5. Cloudflare staging build/deploy of this branch (needed before any staging acceptance).

## 3. Authenticated GSAA opt-in (existing administrator-authorized mechanism)
Public uploads are OFF until a campaign administrator opts the campaign in. Find the ids:
`select workspace_id, campaign_id from public.voiceup_public_campaign_index where slug = 'gau-samman-ahvaan-abhiyan';`
Then, SQL Editor, acting as a real GSAA campaign administrator (replace the three placeholders):
```sql
begin;
select set_config('request.jwt.claims', json_build_object('sub','<ADMIN_AUTH_USER_UUID>','role','authenticated')::text, true);
set local role authenticated;
select public.voiceup_fc_set_public_uploads_v1('<WORKSPACE_ID>','<CAMPAIGN_ID>', true);
commit;
```
It is refused for anyone who is not `campaign_admin` of that campaign. Opt-out is the same call with `false`: it pauses ONLY
self-registered public uploaders (appointed staff, coordinators and admins are untouched); paused uploaders keep read/download
of their own documents; re-enabling restores only those paused by the opt-out.

## 4. Production - surgical scope (NOT promoted)
Include only: `src/components/GsaaFieldCollectionActions.tsx`, `src/components/FieldCollectionRoute.tsx`, `src/utils/routing.ts`,
`src/fieldCollection/{DocumentArchivePanel,GuestLocalPreparation,PreparedDocumentsPanel,SessionCollectionGeography,
collectionGeography,entryLinks,guestLocalStash,localPdf}.ts(x)`, `src/fieldCollection/portalClient.ts`,
`supabase/functions/voiceup-field-collection/index.ts`, the two migrations, and the 3-line `PublicCampaignPage.tsx` hunk.
Blockers found (must be resolved before promotion):
- `PublicCampaignPage.tsx` also holds ~23 lines of another author's uncommitted work: stage ONLY the 3 GSAA lines (`git add -p`).
- `FieldCollectionPortal.tsx` also contains the earlier browser OCR concurrency-pool change (unrelated, untested in a browser):
  decide whether it ships or is split out first.
- Production's Field Collection baseline and ledger are unknown to this workspace: run
  `participant_services_dev_ledger_reconciliation_sql_editor.sql` (read-only) and the public-uploader verification against
  Production first; its preflight will fail if the baseline tables are missing.
- Production Supabase project ref and Cloudflare production target are not available in this workspace.
Never `git add .`; list explicit paths.

## Final sequence (Development -> Cloudflare acceptance -> surgical Production)

### A. Development database (ref ravweavcfrpiykfgtmbf) - SQL Editor, in order
1. Run `supabase/verification/public_uploader_dev_verification_sql_editor.sql` (applies both migrations in one transaction, checks, ROLLBACK). Expect no error.
2. Paste and run `20261217010000_fc_public_uploader_access.sql`, then `20261217020000_fc_public_uploader_hardening.sql`.
3. `npx supabase migration repair --status applied 20261217010000 20261217020000 --linked`  (never `db push`).

### B. Edge Function (Dev)
`npx supabase functions deploy voiceup-field-collection --project-ref ravweavcfrpiykfgtmbf`

### C. Opt-in (SQL Editor, authenticated as the campaign admin)
select workspace_id, campaign_id from public.voiceup_public_campaign_index where slug='gau-samman-ahvaan-abhiyan';
then the set_config/set local role/`voiceup_fc_set_public_uploads_v1(ws,campaign,true)` block above.

### D. Git (explicit paths only; see docs/GSAA-RELEASE-FILE-MANIFEST.sha256 for the file list)
git add -p src/pages/PublicCampaignPage.tsx   # accept ONLY the 2 import hunks + the GsaaFieldCollectionActions hunk
git add <each path listed in the manifest except PublicCampaignPage.tsx>
git diff --cached --stat   # review; must not contain OCR pool-only files or scratch .dbg*.mjs
Note: FieldCollectionPortal.tsx also contains the OCR pool change; for the Production branch use `git add -p` and skip the OCR hunks.

### E. Cloudflare (Windows workspace)
npm run build   (then deploy to project voiceup-staging with the usual wrangler/Pages flow)

### F. Production (NOT before acceptance)
1. Run `supabase/verification/production_closure_probe_readonly.sql` on seseeabxmnsrhghthemd (read-only) and return the output.
2. Closure (27 migrations, static lower bound) is applied only after the probe confirms which objects already exist; exclude 20261216090000/100000/110000.
3. Deploy Edge Function voiceup-field-collection to seseeabxmnsrhghthemd; Vercel deploys the release branch.
