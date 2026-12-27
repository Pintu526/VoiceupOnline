# Thirty-Minute Customer Demonstration Script (Odisha Statewide + GSAA Coexistence)

- **Environment:** Local integrated preview `http://127.0.0.1:5200/` (and portal preview `http://gaumata.cloud.localhost:5200/` after Claude applies the portal v2 patch + owner approves Dev secret/migration).
- **Safety Guardrails:** Synthetic test records only. **ZERO** real SMS/email/WhatsApp sent to authorities. **Do NOT** modify GSAA (`gau-samman-ahvaan-abhiyan`) or Production.

## Prerequisites Before Starting (5 minutes before demo)
1. Confirm `http://127.0.0.1:5200/` returns `HTTP 200`.
2. *(Owner approval required for live location catalog)*: Append `http://localhost:5200,http://127.0.0.1:5200` to Dev secret `LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS`.
3. Sign in manually inside the demo browser at `http://127.0.0.1:5200/campaignOS/admin` using your Workspace Admin / Platform Owner account.
4. Confirm GSAA (`gau-samman-ahvaan-abhiyan`) is untouched (`18` verified supporters on Dev).

## Minute-by-Minute Walkthrough (30 Minutes)

### 0:00 – 5:00 | GSAA Preservation & Multi-Campaign Coexistence
1. Open `/c/gau-samman-ahvaan-abhiyan` and `/campaignOS/gau-samman-ahvaan-abhiyan`.
   - Show unchanged GSAA title, slug, `18` verified supporters, QR code, and language switcher (EN/HI/OR).
2. Open `http://gaumata.cloud.localhost:5200/` (when portal migration is enabled) to show authorized campaigns coexisting cleanly without QA/unrelated tenants leaking.
3. Show legacy bookmark compatibility: `/?ref=TESTCODE` routes directly to GSAA preserving `?ref=`.

### 5:00 – 12:00 | Odisha 147-MLA Authority Configuration (CampaignOS Admin)
1. Open the synthetic QA campaign (`QA Odisha Electoral Routing 2612` — or, once owner activates subscription, the existing `Odisha Cow Slaughter Prevention Act 2024`).
2. Open **Authority Directory**:
   - Search **`Phulbani`** → show Kandhamal reconciliation (3 constituencies).
   - Search **`Nuapada`** → show **`Shri Jay Dholakia` (`OD-AC-071`, BJP)** (updated Nov 2025 by-election; late Shri Rajendra Dholakia preserved in history).
   - Search **`Hinjili`** → confirm official phone is honestly blank (never fabricated).
   - Filter **State = `Odisha`**, District blank → click **`Add 147 verified MLA authorities for constituency routing`**.
3. Assign a **Secondary** and a **CC** authority, click **Save**, hard reload, and verify all **147** MLAs + Secondary + CC persist.
4. Publish (or preview if Draft), hard reload, and verify publication persistence.

### 12:00 – 20:00 | Citizen Signing, Electoral Routing & Appeal Letter (EN / HI / OR)
1. Open the campaign URL in an independent/incognito tab (`/campaignOS/{slug}` and `/c/{slug}`).
2. **Single-AC Block Test:** Select `Odisha` → `Nuapada` → `Komna` → verify automatic match to **`Shri Jay Dholakia — MLA, Nuapada`** with **zero manual dropdown change required**.
3. **Split-Block Guard Test:** Change block to `Bargarh` → `Barpali` → confirm previous MLA clears automatically, explicit prompt appears (`[Bijepur, Bargarh]`), and **Continue/Submit stays disabled** until the citizen chooses one explicitly.
4. **Urban Municipality Test:** Select `Khordha` → `Bhubaneswar Municipal Corporation` → confirm explicit selection of all 8 Khordha constituencies (incl. **`Ekamra-Bhubaneswar`**).
5. Switch language **EN → HI → OR** and verify all electoral prompts and consent boxes translate cleanly.
6. Complete one synthetic signature (Dev screen OTP), verify **duplicate phone prevention**, download **TXT** and **PDF** Individual Appeal Letter addressed **only to the resolved MLA** (confirm zero bulk send to all 147 MLAs!).

### 20:00 – 25:00 | Paper Collection, Fund & Prove Reconciliation
1. Open **Field Collection** on existing QA campaign (`qa-e2e-voiceup-20261222`): show `8` online + `40` scanned = `48` total reconciliation (note handwritten OCR limitation honestly; manual entry/review live).
2. Open **Fund**: show `₹250.75` `reconciled r3` paise ledger + **Export Ledger CSV**.
3. Open **Prove**: show linked `QA Closure Milestone` + **Export Audit CSV**.

### 25:00 – 30:00 | VoiceUp Engine & Closing Q&A
1. Open `/engine/goudhan` *(or placeholder/demo app — do NOT create Goudhan on Dev!)* / `/engine/` to show default `{baseURL}/engine/{applicationSlug}` URL structure with zero `/saas/` segment.
2. Summarize next owner approvals required before Production: MSG91 widget & flag, `C1-DEF-04` Auth Logs, `LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS`, applying `20261227010000_public_portal_directory.sql`, renewing `Gomata Seva Forum` subscription, and disabling `VOICEUP_SHOW_OTP` in Production.
