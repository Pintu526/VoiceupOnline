# Foundation environment certification restart checkpoint

Saved: 2026-12-10 IST, before the required Windows restart.

This checkpoint is evidence-only. No source file, migration, deployment, commit,
branch, or production resource was changed while creating it.

## Authoritative workspace

- Workspace: `D:\VoiceupOnline-ReleaseCandidates\VOICEUP-CONSOLIDATION-20261122`
- Branch: `release/campaignos-launch-preparation-20261116`
- HEAD: `57fc50bfcbbe8392113f14d8daff5207e3092443`
- The pre-existing dirty worktree contains CP1, Engine, and other user-owned work.
- There were 95 pre-existing porcelain status entries before this checkpoint was added.
- Preserve every existing tracked and untracked file. Do not reset, clean, checkout,
  stash, commit, or overwrite the worktree.

## Accepted local certification — do not repeat

- Full serial regression: 1,512 tests; 1,504 pass; 8 environment-gated skip;
  0 fail.
- Focused CP1/security regression: 145 pass; 0 fail.
- TypeScript: pass.
- `git diff --check`: pass.
- CP1 recovery evidence was materially applicable: 70/73 byte-identical files;
  three files differed only by a terminal blank line.
- CP1 recovery ZIP SHA-256:
  `f1320980f3d4dfd3b903e68f0f4d02c52fb5c32454eb1e35b393a33e1b04253c`.

## Authorized Development environment

- Project: `VoiceUp Development`
- Project ref: `ravweavcfrpiykfgtmbf`
- Status at certification: `ACTIVE_HEALTHY`
- Region: `ap-northeast-1`
- PostgreSQL: `17.6.1.147`
- Production project was not accessed.
- No OTP, email, SMS, paid-provider, migration, or deployment call was made.

## Environment test evidence

- Four PostgreSQL canonical-location repository integration tests passed against
  the linked Development database: 4 pass, 0 fail, 0 skip.
- The approved P0 Development runtime certification passed at
  `2026-12-09T15:31:17.8789579Z`, run ID `88880dc03f9d487c`.
- P0 coverage included writer/privilege inventory, tenant containment, atomic
  service-role runtime, original-history recovery, rollback integrity, and
  competing-claim serialization.
- Every synthetic mutation ran inside a transaction and rolled back.
- Durable copied evidence is in
  `evidence/p0-dev-runtime-88880dc03f9d487c/`.

## Auth and provider observations

- Development signup was enabled.
- Email and phone autoconfirm were disabled.
- SMS provider configuration was present.
- Google and email providers were enabled.
- Provider secret names/digests were inventoried without reading secret values.
- No delivery or paid-provider request was executed.
- The following CP1 functions were not deployed and therefore remain disabled:
  `voiceup-auth-email`, `voiceup-account-password`,
  `voiceup-dependent-account`, and `voiceup-universal-identity`.
- Their hook-signing, password-pepper, redirect-control, and enablement settings
  were not configured in the Development secret inventory.
- Deployed Auth-hook/provider certification is therefore blocked; do not claim it
  and do not enable any of these paths without an approved deployment procedure.

## Edge deployment inventory

- 19 functions were deployed; all 19 were `ACTIVE`.
- 15 had JWT verification enabled; four intentional worker boundaries had it
  disabled.
- Unauthenticated runtime probes returned HTTP 401 for all six Foundation
  functions below.

| Function | Version | JWT | Deployed bundle SHA-256 |
| --- | ---: | :---: | --- |
| `location-api-v1` | 32 | yes | `3822b47ca844db6380811fd9e94465b3cce1c67293abf9ca4c446b8be953faae` |
| `voiceup-location-catalog-v1` | 32 | yes | `19d6aad02475554f2eed5ab524137b6ca700446674ce9ce3c9848109d092ad62` |
| `voiceup-campaign-location-shadow` | 30 | yes | `7fa8f0c03928e34ee9eb96f638c11965e5e378d4217cc6a3aec7e537541724b6` |
| `voiceup-auth-context` | 35 | yes | `45038bb628a3f536e0ede8c3380363c010a465ddbd6048fbf860a12b0de47630` |
| `voiceup-public-signing` | 43 | yes | `d09d8a4871cebe062467170a601a7f1560eeefce46f2973adc66eb28b1ac0962` |
| `voiceup-workspace-state` | 42 | yes | `64fbd6a82e074feeae7b602c122212f65af79598585a80e9ce9ca7c930f0f497` |

Downloaded-source compatibility observations:

- Exact entrypoint: `location-api-v1`, `voiceup-auth-context`.
- Equivalent after line-ending normalization:
  `voiceup-campaign-location-shadow`.
- Runtime-equivalent type-only local difference: `voiceup-workspace-state`.
- Deployed source behind the local source: `voiceup-location-catalog-v1`.
- Materially behind local/ongoing CP2 source: `voiceup-public-signing`.

## Migration reconciliation finding

- Local migration entries: 80.
- Recorded in both local and Development history: 10.
- Local-only/unrecorded remotely: 70.
- Remote-only: 0.
- First recorded remote revision: `20261129040000`.
- Last recorded remote revision: `20261202030000`.
- Latest local revision: `20261209030000`.
- CP1 migrations dated 20261206 through 20261209 were not recorded remotely.
- This does not prove that every corresponding schema object is absent, but it
  prevents certification of authoritative migration provenance.
- Do not run `migration repair`, `db push`, migrations, or deployments without
  explicit approval and CP2 revision reconciliation.

## Four remaining environment-gated tests

Do not rerun the four completed PostgreSQL tests. The remaining tests require
credentials that were not present locally and cannot be recovered from deployed
secret digests.

1. `tests/locationApiClient.integration.test.mjs`
2. `tests/campaignLocationPlatformAdapter.integration.test.mjs`

These require the authorized Development Location API key at:

`%TEMP%\voiceup-location-api-dev-test-key.txt`

3. `tests/campaignLocationShadowEndpoint.integration.test.mjs`
4. `tests/locationBrowserCatalogEndpoint.integration.test.mjs`

These require a short-lived approved synthetic Development user session and
scoped workspace/campaign fixture. Required variable families are:

- `RUN_A11B_DEVELOPMENT_INTEGRATION=true` plus `A11B_DEV_*` values.
- `RUN_STEP8_DEVELOPMENT_INTEGRATION=true` plus `STEP8_DEV_*` values.

Never paste secrets into chat or commit them. Inject them through the approved
secure credential facility, then run only these four test files serially.

## Exact continuation sequence after restart

1. Open the same authoritative workspace and confirm branch/HEAD above.
2. Run `git status --short --branch` only to verify that all CP1, Engine, CP2,
   and checkpoint files remain present. Do not alter the worktree.
3. Read this checkpoint and the copied P0 evidence. Do not repeat the accepted
   full regression, focused CP1 suite, TypeScript, or completed PostgreSQL tests.
4. Confirm Desktop Codex CP2 ownership/status before touching any shared public
   signing, locale, Auth-panel, or Edge-function file.
5. If the secure credentials have been supplied, execute only the four remaining
   environment-gated tests serially. Otherwise record the credential/authorization
   block and continue only read-only reconciliation.
6. After CP2 completes, compare its exact source revision with the deployed Edge
   versions and the migration ledger before proposing any deployment action.
7. Any migration-history repair, CP1 function deployment, Auth hook activation,
   enablement flag, or provider call requires explicit user approval.

## Remaining closure gates

- Four credential-gated endpoint integrations.
- CP2 completion and exact-revision integration.
- Reconciliation of 70 local-only migration records.
- Approved Development deployment of the four disabled CP1/Auth functions.
- Post-deployment Auth-hook/provider certification without paid delivery.
- Final combined-revision validation after CP2, without repeating evidence that
  remains revision-compatible.
