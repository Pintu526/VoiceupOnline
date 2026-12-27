import test from "node:test";
import assert from "node:assert/strict";
import {
  ODISHA_ASSEMBLY_CONSTITUENCIES,
  ODISHA_BLOCK_CONSTITUENCY_MAPPINGS,
  ODISHA_ELECTORAL_METADATA,
  constituencyToAuthorityDirectoryEntry,
  constituencyToAuthorityRule,
  getElectoralDatasetForState,
  listAllVerifiedOdishaMlaDirectoryEntries,
  resolveConstituenciesForLocation,
  resolveElectoralDistrictName
} from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import {
  getAuthorityOptionsForCampaign,
  getSignerSelectedAuthority,
  resolveElectoralAuthoritiesForSigner
} from "../src/utils/authority.ts";
import {
  buildIndividualAppealLetter,
  getIndividualAppealRecipient
} from "../src/businessOs/individualAppeal.ts";
import { authorityDirectory } from "../src/authorityDirectory.ts";

test("all 147 Odisha Assembly constituencies and 314 LGD blocks are loaded and verified", () => {
  assert.equal(ODISHA_ELECTORAL_METADATA.totalConstituencies, 147);
  assert.equal(ODISHA_ELECTORAL_METADATA.verifiedConstituencies, 147);
  assert.equal(ODISHA_ASSEMBLY_CONSTITUENCIES.length, 147);
  assert.equal(ODISHA_ELECTORAL_METADATA.totalLgdBlocks, 314);
  assert.equal(ODISHA_ELECTORAL_METADATA.mappedLgdBlocks, 314);
  assert.equal(ODISHA_ELECTORAL_METADATA.unmappedLgdBlocks, 0);
  assert.equal(ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.length, 314);

  const acNos = new Set(ODISHA_ASSEMBLY_CONSTITUENCIES.map((c) => c.acNo));
  assert.equal(acNos.size, 147);
  for (let i = 1; i <= 147; i++) assert.ok(acNos.has(i), `Missing AC #${i}`);

  for (const c of ODISHA_ASSEMBLY_CONSTITUENCIES) {
    assert.equal(c.verificationStatus, "verified");
    assert.equal(c.sourceUrl, "https://assembly.odisha.gov.in/MemberofAssembly.aspx");
    assert.match(c.retrievedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(c.mlaName.trim().length > 2, `Missing MLA for ${c.acCode}`);
    assert.ok(c.officialEmail.includes("@"), `Missing official email for ${c.acCode}`);
  }
  // Hinjili phone is honestly unpublished on assembly.odisha.gov.in — never fabricated.
  const hinjili = ODISHA_ASSEMBLY_CONSTITUENCIES.find((c) => c.acNo === 131);
  assert.equal(hinjili?.officialPhone, "");
});

test("Nuapada AC-71 reflects the November 2025 by-election MLA and preserves audit history", () => {
  const nuapada = ODISHA_ASSEMBLY_CONSTITUENCIES.find((c) => c.acNo === 71);
  assert.ok(nuapada);
  assert.equal(nuapada.mlaName, "Shri Jay Dholakia");
  assert.equal(nuapada.party, "Bharatiya Janata Party");
  assert.equal(nuapada.history?.length, 1);
  assert.equal(nuapada.history?.[0].officeholder, "Shri Rajendra Dholakia");
  assert.match(nuapada.history?.[0].sourceUrl ?? "", /ceoodisha\.nic\.in/);

  const rule = constituencyToAuthorityRule(nuapada, "Cow Protection");
  assert.equal(rule.intelligence?.officeholderHistory.length, 1);
  assert.equal(rule.intelligence?.officeholderHistory[0].officeholder.value, "Shri Rajendra Dholakia");
  assert.equal(rule.electoralVerification?.status, "verified");
});

test("district spelling variations and Kandhamal/Phulbani reconcile to canonical LGD names", () => {
  const ds = getElectoralDatasetForState("Odisha");
  assert.ok(ds);
  assert.equal(resolveElectoralDistrictName(ds, "Phulbani"), "Kandhamal");
  assert.equal(resolveElectoralDistrictName(ds, "Kandhamal"), "Kandhamal");
  assert.equal(resolveElectoralDistrictName(ds, "Bolangir"), "Balangir");
  assert.equal(resolveElectoralDistrictName(ds, "Kalhandi"), "Kalahandi");
  assert.equal(resolveElectoralDistrictName(ds, "Malkanagiri"), "Malkangiri");
  assert.equal(resolveElectoralDistrictName(ds, "Nawarangpur"), "Nabarangpur");
  assert.equal(resolveElectoralDistrictName(ds, "Jagatsinghpur"), "Jagatsinghapur");
  assert.equal(resolveElectoralDistrictName(ds, "Khorda"), "Khordha");
  assert.equal(resolveElectoralDistrictName(ds, "Khurda"), "Khordha");
  assert.equal(resolveElectoralDistrictName(ds, "Subarnapur"), "Sonepur");
  // Phulbani district lookup resolves all 3 Kandhamal constituencies
  const res = resolveConstituenciesForLocation({ state: "Odisha", district: "Phulbani" });
  assert.equal(res.mode, "district_selection_required");
  assert.equal(res.requiresExplicitSelection, true);
  assert.equal(res.candidates.length, 3);
});

test("single-AC blocks auto-resolve and split multi-AC blocks require explicit selection", () => {
  // Padampur / Paikmal is a whole block inside AC-1 Padampur
  const single = resolveConstituenciesForLocation({ state: "Odisha", district: "Bargarh", block: "Paikmal" });
  assert.equal(single.mode, "auto_single_block");
  assert.equal(single.requiresExplicitSelection, false);
  assert.equal(single.resolved?.acNo, 1);

  // Barpali block is split across AC-2 Bijepur and AC-3 Bargarh (ECI Schedule XXII)
  const split = resolveConstituenciesForLocation({ state: "Odisha", district: "Bargarh", block: "Barpali" });
  assert.equal(split.mode, "ambiguous_split_block");
  assert.equal(split.requiresExplicitSelection, true);
  assert.equal(split.resolved, null);
  assert.deepEqual(split.candidates.map((c) => c.acNo).sort((a, b) => a - b), [2, 3]);

  // Explicit constituency selection resolves split block deterministically
  const explicit = resolveConstituenciesForLocation({
    state: "Odisha",
    district: "Bargarh",
    block: "Barpali",
    constituencyCode: "OD-AC-003"
  });
  assert.equal(explicit.mode, "explicit");
  assert.equal(explicit.requiresExplicitSelection, false);
  assert.equal(explicit.resolved?.acNo, 3);

  // Malkangiri Chitrakonda (formerly Kudumulugumma) maps to AC-147
  const chitra = resolveConstituenciesForLocation({ state: "Odisha", district: "Malkangiri", block: "Chitrakonda" });
  assert.equal(chitra.mode, "auto_single_block");
  assert.equal(chitra.resolved?.acNo, 147);
});

test("all 147 verified Odisha MLAs appear in the reusable Authority directory selector", () => {
  const mlaEntries = listAllVerifiedOdishaMlaDirectoryEntries();
  assert.equal(mlaEntries.length, 147);
  for (const entry of mlaEntries) {
    assert.ok(authorityDirectory.some((item) => item.id === entry.id), `Missing ${entry.id} in authorityDirectory`);
  }
  const sample = constituencyToAuthorityDirectoryEntry(ODISHA_ASSEMBLY_CONSTITUENCIES[0]);
  assert.equal(sample.kind, "Political");
  assert.equal(sample.state, "Odisha");
});

test("statewide Odisha campaign routes MLAs, resolves signing recipient, and generates individual appeal letter", () => {
  const allRules = ODISHA_ASSEMBLY_CONSTITUENCIES.map((c) => constituencyToAuthorityRule(c, "Cow Protection"));
  const statewideCampaign = {
    id: "cmp-odisha-test",
    slug: "odisha-test",
    title: "Odisha Assembly Appeal Test",
    category: "Cow Protection",
    state: "Odisha",
    district: "",
    block: "",
    panchayat: "",
    authorityTargetLevel: "district",
    authoritySelectionMode: "public_choice",
    appealContent: "Please support this public petition."
  };

  const opts = getAuthorityOptionsForCampaign(statewideCampaign, allRules);
  assert.equal(opts.length, 147, "Statewide Odisha campaign must expose all 147 constituency MLAs");

  // Single-AC block signer auto-resolves AC-71 Nuapada (Jay Dholakia)
  const resolved = resolveElectoralAuthoritiesForSigner(statewideCampaign, opts, {
    district: "Nuapada",
    block: "Komna"
  });
  assert.equal(resolved.mode, "auto_single_block");
  assert.equal(resolved.options.length, 1);
  assert.match(resolved.options[0].name, /Jay Dholakia/);

  // Individual appeal letter addresses the resolved MLA directly
  const recipient = getIndividualAppealRecipient(
    opts,
    { campaignId: statewideCampaign.id, status: "verified", selectedAuthorityId: resolved.recommendedId },
    statewideCampaign.id
  );
  assert.ok(recipient);
  const letter = buildIndividualAppealLetter({
    recipient,
    campaignTitle: statewideCampaign.title,
    appeal: statewideCampaign.appealContent,
    includedName: "Synthetic Test Citizen"
  });
  assert.match(letter, /Shri Jay Dholakia/);
  assert.match(letter, /Nuapada/);
  assert.match(letter, /Odisha Legislative Assembly/);
  assert.match(letter, /Synthetic Test Citizen/);

  // District-scoped campaign still strictly excludes wrong districts (F-24)
  const khordhaCampaign = { ...statewideCampaign, district: "Khordha" };
  const khordhaOpts = getAuthorityOptionsForCampaign(khordhaCampaign, allRules);
  assert.equal(khordhaOpts.length, 8);
  assert.ok(khordhaOpts.every((a) => a.district === "Khordha"));
});

test("getSignerSelectedAuthority auto-resolves single-AC blocks, blocks ambiguous split blanks, and drops stale selections", () => {
  const allRules = ODISHA_ASSEMBLY_CONSTITUENCIES.map((c) => constituencyToAuthorityRule(c, "Cow Protection"));
  const statewideCampaign = {
    id: "cmp-odisha-submit-guard",
    slug: "odisha-submit-guard",
    title: "Odisha Electoral Routing Guard Test",
    category: "Cow Protection",
    state: "Odisha",
    district: "",
    block: "",
    panchayat: "",
    authorityTargetLevel: "district",
    authoritySelectionMode: "public_choice",
    appealContent: "Synthetic appeal body."
  };

  // 1. Single-AC block (Komna -> AC-71 Nuapada) auto-resolves even when selectedAuthorityId is empty
  const auto = getSignerSelectedAuthority(statewideCampaign, "", allRules, {
    district: "Nuapada",
    block: "Komna"
  });
  assert.equal(auto.id, "electoral-od-ac-071");
  assert.match(auto.name, /Jay Dholakia/);

  // 2. Split multi-AC block (Barpali -> AC-2 Bijepur, AC-3 Bargarh) NEVER silently falls back to options[0]
  const ambiguousBlank = getSignerSelectedAuthority(statewideCampaign, "", allRules, {
    district: "Bargarh",
    block: "Barpali"
  });
  assert.equal(ambiguousBlank.id, "");
  assert.equal(ambiguousBlank.name, "");

  // 3. Stale selection from an unrelated constituency is rejected for a split block
  const staleSplit = getSignerSelectedAuthority(statewideCampaign, "electoral-od-ac-071", allRules, {
    district: "Bargarh",
    block: "Barpali"
  });
  assert.equal(staleSplit.id, "");

  // 4. Valid explicit selection for a split block succeeds
  const explicitSplit = getSignerSelectedAuthority(statewideCampaign, "electoral-od-ac-003", allRules, {
    district: "Bargarh",
    block: "Barpali"
  });
  assert.equal(explicitSplit.id, "electoral-od-ac-003");
  assert.match(explicitSplit.name, /Bargarh/);

  // 5. District-only location (no block) requires explicit constituency selection
  const districtOnly = getSignerSelectedAuthority(statewideCampaign, "", allRules, {
    district: "Khordha"
  });
  assert.equal(districtOnly.id, "");

  // 6. Stale selection from wrong district is auto-replaced on single-AC block
  const staleSingle = getSignerSelectedAuthority(statewideCampaign, "electoral-od-ac-001", allRules, {
    district: "Nuapada",
    block: "Komna"
  });
  assert.equal(staleSingle.id, "electoral-od-ac-071");

  // 7. Full & public-stripped serialized payloads stay well within JSONB/Edge limits
  const fullBytes = Buffer.byteLength(JSON.stringify(allRules));
  const stripped = allRules.map(({ intelligence, ...rest }) => rest);
  const publicBytes = Buffer.byteLength(JSON.stringify(stripped));
  assert.ok(fullBytes < 512 * 1024, `Unexpected full payload size: ${fullBytes}`);
  assert.ok(publicBytes < 200 * 1024, `Unexpected public payload size: ${publicBytes}`);
});

test("hyphenated constituency names are complete and urban municipalities require explicit selection", () => {
  // No constituency name should suffer PDF line-wrap truncation
  for (const c of ODISHA_ASSEMBLY_CONSTITUENCIES) {
    assert.ok(!c.constituencyName.endsWith("-"), `Truncated constituency name on AC-${c.acNo}: ${c.constituencyName}`);
    assert.ok(!/^[A-Z\s]{3,}\s+1\./.test(c.extentSummary), `Wrapped prefix leaked into extentSummary on AC-${c.acNo}`);
  }
  assert.equal(ODISHA_ASSEMBLY_CONSTITUENCIES.find((c) => c.acNo === 91)?.constituencyName, "Choudwar-Cuttack");
  assert.equal(ODISHA_ASSEMBLY_CONSTITUENCIES.find((c) => c.acNo === 103)?.constituencyName, "Balikuda-Erasama");
  assert.equal(ODISHA_ASSEMBLY_CONSTITUENCIES.find((c) => c.acNo === 114)?.constituencyName, "Ekamra-Bhubaneswar");

  // Urban municipality/ward entries never silently guess a rural block
  const bmc = resolveConstituenciesForLocation({
    state: "Odisha",
    district: "Khordha",
    block: "Bhubaneswar Municipal Corporation"
  });
  assert.equal(bmc.mode, "district_selection_required");
  assert.equal(bmc.requiresExplicitSelection, true);
  assert.equal(bmc.resolved, null);
  assert.equal(bmc.candidates.length, 8);
  assert.ok(bmc.candidates.some((c) => c.acNo === 114 && c.constituencyName === "Ekamra-Bhubaneswar"));

  const sambalpurUrban = resolveConstituenciesForLocation({
    state: "Odisha",
    district: "Sambalpur",
    block: "Sambalpur (M)"
  });
  assert.equal(sambalpurUrban.mode, "district_selection_required");
  assert.equal(sambalpurUrban.requiresExplicitSelection, true);
  assert.equal(sambalpurUrban.resolved, null);
  assert.equal(sambalpurUrban.candidates.length, 4);
});

test("Odisha rejects same-district MLA outside a verified split block", () => {
  const rules = ODISHA_ASSEMBLY_CONSTITUENCIES.map(
    c => constituencyToAuthorityRule(c, "Cow Protection")
  );
  const campaign = {
    category: "Cow Protection",
    state: "Odisha",
    district: "",
    block: "",
    panchayat: "",
    authorityTargetLevel: "district",
    authoritySelectionMode: "public_choice"
  };
  const place = { district: "Bargarh", block: "Barpali" };
  assert.equal(getSignerSelectedAuthority(
    campaign, "electoral-od-ac-001", rules, place
  ).id, "");
  for (const id of ["electoral-od-ac-002", "electoral-od-ac-003"]) {
    assert.equal(getSignerSelectedAuthority(
      campaign, id, rules, place
    ).id, id);
  }
});

test("Odisha single block replaces stale same-district MLA", () => {
  const rules = ODISHA_ASSEMBLY_CONSTITUENCIES.map(
    c => constituencyToAuthorityRule(c, "Cow Protection")
  );
  const campaign = {
    category: "Cow Protection",
    state: "Odisha",
    district: "",
    block: "",
    panchayat: "",
    authorityTargetLevel: "district",
    authoritySelectionMode: "public_choice"
  };
  const recipient = getSignerSelectedAuthority(
    campaign, "electoral-od-ac-003", rules,
    { district: "Bargarh", block: "Paikmal" }
  );
  assert.equal(recipient.id, "electoral-od-ac-001");
});
