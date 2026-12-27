# Odisha Statewide Campaign Readiness — Gomata Seva Forum

- **Updated:** 2026-12-27 IST
- **Inspection Mode:** Strictly **READ ONLY** against Development Supabase `ravweavcfrpiykfgtmbf`
- **Customer Data Modified:** **NONE** (`gau-samman-ahvaan-abhiyan` and `odisha-cow-slaughter-prevention-act-2024` untouched)
- **Replacement Campaign Created:** **NO**

## 1. Existing Paused Odisha Campaign Audit

| Field | Live Value in Dev DB |
|-------|----------------------|
| **Organisation** | `Gomata Seva Forum` (`tenant-1795578093248-daaaf5e7248b`) |
| **Workspace ID** | `workspace-1795578093247-25f9da76d520` |
| **Campaign ID** | `cmp-1795578093248-4a769672f632` |
| **Slug** | `odisha-cow-slaughter-prevention-act-2024` |
| **Title** | `Odisha Cow Slaughter Prevention Act 2024` |
| **Current Status** | **`Paused`** (NOT present in `voiceup_public_campaign_index`) |
| **Signers / Scans** | `0` signers, `0` scans |
| **Created & Published** | `2026-11-25T03:41:33.248Z` (`auditLogs`: only `campaign.created` and `campaign.published`) |
| **Last Workspace Update** | `2026-11-28 22:00:58.46696+00` |
| **Exact Reason for `Paused`** | **Free Trial expired on `2026-11-26`**; migration **`20261129040000_automatic_trial_expiry_pause`** (verified in Dev migration ledger) auto-paused active campaigns after trial expiry. No manual `campaign.paused` audit log exists. |
| **Workspace Owner / Role** | `admin@voiceup.live` (`313039c8-4b2a-4314-8eae-fdf915ce135f`) — `workspace_admin`, `active: true` (`0` rows in `workspace_resource_members`) |
| **Subscription** | `Free Trial` (`subscriptionStatus: "Trial"`, **`trialEndsAt: "2026-11-26"` EXPIRED**, `renewsAt: "2026-11-26"`, `monthlySignatureLimit: 100`, `monthlyScanLimit: 10`, `monthlyMessageLimit: 0`, `seats: 1`, `enabledFeatureKeys: ["public_signing", "basic_reports"]`) |
| **Campaign Dates** | `startDate: "2026-11-25"`, **`endDate: "2026-12-25"` (EXPIRED)** |
| **Geography** | `geographyMode: "global"`, `campaignScope: "national"`, `country: "India"`, **`state: ""`**, `district: ""`, `block: ""`, `panchayat: ""` |
| **Required Signer Fields** | `["name", "phone"]` (missing `"state"`, `"district"`, `"block"`) |
| **Authorities** | `authorityTargetLevel: "country"`, `authoritySelectionMode: "admin_enforced"`, `selectedAuthorityId: ""`, **`authorities: []` (`0` rules)** |
| **Hero Image** | `""` (empty) |
| **Directory Visibility** | `publicDirectoryVisible`, `featured`, `displayOrder` — absent (**default DENIED**) |
| **Locks** | All `*LockedBySaas` flags are `false` |

### Existing Campaign Content & Demands
- **Description:** *"Gomata Seva Forum is launching a public campaign in India to Appeal to the Government of Odisha to enact the proposed Cow Slaughter Prevention Act 2024. Mobilize public support through a peaceful, democratic citizen campaign to strengthen cow protection and encourage timely legislative action. Add your voice and help build visible support."*
- **Appeal Content:** *"I support "Odisha Cow Slaughter Prevention Act 2024" and request the relevant authority, community leaders, and stakeholders to take timely action. Appeal to the Government of Odisha to enact the proposed Cow Slaughter Prevention Act 2024. Mobilize public support through a peaceful, democratic citizen campaign to strengthen cow protection and encourage timely legislative action."*

### Can It Be Resumed Without Recreation?
**YES — no recreation required.** Once the workspace subscription is renewed/activated, the existing campaign (`cmp-1795578093248-4a769672f632`) can be updated **in place** to use the 147-MLA statewide routing and republished, preserving its ID, slug, and history.

## 2. Electoral Authority Readiness (Verified Locally)

| Check | Status | Evidence |
|-------|--------|----------|
| 147 Assembly constituencies & sitting MLAs | **PASS** | `147/147` verified from `https://assembly.odisha.gov.in/MemberofAssembly.aspx` (`2026-12-26`): BJP `79`, BJD `50`, INC `14`, Independent `3`, CPI(M) `1`. Emails: `147/147`. Phones: `146/147` (`AC-131 Hinjili` honestly blank). |
| By-election accuracy & history | **PASS** | `AC-71 Nuapada` updated to **Shri Jay Dholakia (BJP)** (Nov 2025 by-election, `ceoodisha.nic.in`), preserving late Shri Rajendra Dholakia (BJD) in `officeholderHistory`. |
| Truncated hyphenated names | **PASS** | `AC-91 Choudwar-Cuttack`, `AC-103 Balikuda-Erasama`, `AC-114 Ekamra-Bhubaneswar` fixed; zero trailing `-` names remain. |
| 314-block geographical routing | **PASS** | Parsed verbatim from ECI Delimitation Order 2008 Schedule XXII: `264` single-AC whole blocks, `50` split multi-AC blocks, `0` unmapped (incl. `Chitrakonda`, formerly `Kudumulugumma`). |
| District alias reconciliation | **PASS** | `Kandhamal`/`Phulbani`, `Bolangir`/`Balangir`, `Kalhandi`/`Kalahandi`, `Malkanagiri`/`Malkangiri`, `Nawarangpur`/`Nabarangpur`, `Jagatsinghpur`/`Jagatsinghapur`, `Khorda`/`Khurda`/`Khordha`, `Subarnapur`/`Sonepur`. |
| Single-AC auto-resolution | **PASS (Unit)** | `Komna` → `AC-71 Nuapada` (`Shri Jay Dholakia`), `Paikmal` → `AC-1`, `Chitrakonda` → `AC-147` auto-populate even when `selectedAuthorityId` is `""`. |
| Split-block mandatory selection | **PASS (Unit)** | `Barpali` → `[AC-2 Bijepur, AC-3 Bargarh]`; blank/stale selection rejected, `electoralSelectionMissing` blocks advance/submit. |
| Urban municipality / ward handling | **PASS (Unit)** | `Bhubaneswar Municipal Corporation` (`Khordha`, 8 ACs incl. `Ekamra-Bhubaneswar`) and `Sambalpur (M)` (`Sambalpur`, 4 ACs) return `district_selection_required` (`requiresExplicitSelection: true`). |
| Location change clears stale recipient | **PASS (Unit & Code)** | `useEffect` in `PublicCampaignPage.tsx` clears invalid IDs and auto-replaces stale single-block selections. |
| Primary, Secondary & CC persistence | **PASS (Fixed locally)** | `Campaign.secondaryAuthorityIds` & `Campaign.ccAuthorityIds` persisted in `src/types.ts` + `src/pages/app/CampaignsTab.tsx`. |
| Personalised PDF & TXT appeal | **PASS (Unit) / NOT TESTED (Live `:5200`)** | `buildIndividualAppealLetter` verified with `AC-71 Shri Jay Dholakia` + EN/HI/OR text; live signed PDF download pending owner session. |
| No unintended bulk delivery to 147 MLAs | **PASS (Code)** | Zero bulk-send loop exists; appeals are individual citizen-prepared downloads + single-recipient `mailto:`. |
| Serialized payload size (147 rules) | **PASS** | `375,427 B` full (private `voiceup_workspaces.data`) / `119,464 B` stripped (`voiceup_public_campaign_index.authorities` via `voiceup_strip_authority_research_from_public_index()`). |

## 3. Exact Owner-Operated UI Steps to Publish Existing Campaign (After Approval)
1. **Renew/activate subscription** for workspace `workspace-1795578093247-25f9da76d520` (`Gomata Seva Forum`) in SaaS Admin (`/admin?tab=saas`).
2. Sign in as `admin@voiceup.live` (or authorized Platform Owner) on `/campaignOS/admin` and open **`Odisha Cow Slaughter Prevention Act 2024`** (do NOT create a duplicate campaign).
3. Update **Dates**: set `endDate` to a future date.
4. Update **Geography**: set `Geography Mode` = `India Detailed`, `Campaign Scope` = `State / Province`, `State` = `Odisha`, leave `District` **blank** (statewide).
5. Update **Required Supporter Fields**: keep `name`, `phone`; enable `state`, `district`, `block`.
6. Open **Authority Directory**: filter State = `Odisha` (District blank) → click **`Add 147 verified MLA authorities for constituency routing`** (sets `authorityTargetLevel: "district"` and `authoritySelectionMode: "public_choice"`). Optionally set common **Secondary** and **CC** authorities.
7. Upload approved **Hero Image** (prefer URL/Storage asset, not inline base64, for fast portal cards).
8. Verify **Directory Visibility** checkbox (`publicDirectoryVisible`) — leave **unchecked** until owner approves listing on `gaumata.cloud`. Set `featured` and `displayOrder` as desired.
9. Click **Save**, hard reload, confirm **147** MLA rules + Secondary/CC survive, then click **Publish** and hard reload again.
10. Only when ready for `gaumata.cloud`, platform owner authorizes `workspace-1795578093247-25f9da76d520` via `voiceup_admin_set_portal_workspace(...)` (after migration `20261227010000` is applied).
11. **GSAA preservation check:** Confirm `gau-samman-ahvaan-abhiyan` (`cmp-goudhan-gau-samman`, `18` verified supporters) remains untouched and continues serving at `/c/gau-samman-ahvaan-abhiyan` and `/campaignOS/gau-samman-ahvaan-abhiyan`.
