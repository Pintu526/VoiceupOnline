import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ODISHA_ASSEMBLY_CONSTITUENCIES,
  constituencyToAuthorityRule,
  getElectoralDatasetForState,
  resolveConstituenciesForLocation,
  resolveElectoralDistrictName
} from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import { validateSignerAuthoritySelection } from "../supabase/functions/voiceup-public-signing/logic.ts";

const all147 = ODISHA_ASSEMBLY_CONSTITUENCIES.map((c) => constituencyToAuthorityRule(c, "Cow Protection"));
const statewideCampaign = { state: "Odisha", district: "", block: "", authoritySelectionMode: "public_choice" };
const dataset = getElectoralDatasetForState("Odisha");
const canonicalizeDistrict = (raw) => resolveElectoralDistrictName(dataset, raw);

function buildCrosswalk(state, district, block) {
  const res = resolveConstituenciesForLocation({ state, district, block });
  const distRes = district ? resolveConstituenciesForLocation({ state, district }) : null;
  return {
    mode: res.mode,
    requiresExplicitSelection: res.requiresExplicitSelection,
    candidates: res.candidates,
    likely: res.likely,
    inDistrictCodes: distRes ? distRes.candidates.map((c) => c.acCode) : res.candidates.map((c) => c.acCode)
  };
}

test("P0-A: electoral validation appears EXACTLY once in invokeMutation, never in participation request handlers", () => {
  const src = readFileSync(new URL("../supabase/functions/voiceup-public-signing/index.ts", import.meta.url), "utf8");
  const matches = src.match(/validateSignerAuthoritySelection\(/g) ?? [];
  assert.equal(matches.length, 1, `Expected exactly 1 call to validateSignerAuthoritySelection, found ${matches.length}`);

  const reqStart = src.indexOf("async function invokeParticipationRequest(");
  const readStart = src.indexOf("async function invokeParticipationRequestRead(");
  const readEnd = src.indexOf("Deno.serve(", readStart);
  assert.ok(reqStart > 0 && readStart > reqStart && readEnd > readStart);

  const reqBody = src.slice(reqStart, readStart);
  const readBody = src.slice(readStart, readEnd);
  assert.doesNotMatch(reqBody, /\bvalidateSignerAuthoritySelection\b/);
  assert.doesNotMatch(reqBody, /\baction === "submit_support"/);
  assert.doesNotMatch(reqBody, /\bprofile\./);
  assert.doesNotMatch(readBody, /\bvalidateSignerAuthoritySelection\b/);
  assert.doesNotMatch(readBody, /\baction === "submit_support"/);
  assert.doesNotMatch(readBody, /\bprofile\./);
});

test("P0-B1: Bargarh/Paikmal expected OD-AC-001 MUST NOT fall through to OD-AC-003 when OD-AC-001 is missing", () => {
  const cw = buildCrosswalk("Odisha", "Bargarh", "Paikmal");
  assert.equal(cw.mode, "auto_single_block");
  const missingAc001 = all147.filter((a) => a.constituencyCode !== "OD-AC-001");
  const res = validateSignerAuthoritySelection({
    campaign: statewideCampaign,
    authorities: missingAc001,
    selectedAuthorityId: "electoral-od-ac-003",
    signerDistrict: "Bargarh",
    signerBlock: "Paikmal",
    canonicalizeDistrict,
    crosswalk: cw
  });
  assert.deepEqual(res, { ok: false, code: "authority_configuration_incomplete" });

  // Also fails closed when blank
  const blank = validateSignerAuthoritySelection({
    campaign: statewideCampaign,
    authorities: missingAc001,
    selectedAuthorityId: "",
    signerDistrict: "Bargarh",
    signerBlock: "Paikmal",
    canonicalizeDistrict,
    crosswalk: cw
  });
  assert.deepEqual(blank, { ok: false, code: "authority_configuration_incomplete" });
});

test("P0-B2: unmapped electoral locations NEVER accept arbitrary statewide recipients", () => {
  const unmappedCw = buildCrosswalk("Odisha", "", "");
  assert.equal(unmappedCw.mode, "unmapped");
  assert.deepEqual(
    validateSignerAuthoritySelection({
      campaign: statewideCampaign,
      authorities: all147,
      selectedAuthorityId: "electoral-od-ac-071",
      crosswalk: unmappedCw
    }),
    { ok: false, code: "invalid_authority_recipient" }
  );
  assert.deepEqual(
    validateSignerAuthoritySelection({
      campaign: statewideCampaign,
      authorities: all147,
      selectedAuthorityId: "",
      crosswalk: unmappedCw
    }),
    { ok: false, code: "location_required_for_authority" }
  );
});

test("P0-B3: canonical locationReference must match supplied district and block text", () => {
  const cw = buildCrosswalk("Odisha", "Nuapada", "Komna");
  const mismatchedRef = {
    verificationState: "canonical_verified",
    level: "block",
    labelSnapshot: "Barpali",
    lineageSnapshot: [{ level: "district", labelSnapshot: "Bargarh" }]
  };
  assert.deepEqual(
    validateSignerAuthoritySelection({
      campaign: statewideCampaign,
      authorities: all147,
      selectedAuthorityId: "electoral-od-ac-071",
      locationReference: mismatchedRef,
      signerDistrict: "Nuapada",
      signerBlock: "Komna",
      canonicalizeDistrict,
      crosswalk: cw
    }),
    { ok: false, code: "location_authority_mismatch" }
  );

  // Matching canonical reference using legacy spelling alias (Phulbani == Kandhamal) succeeds
  const phulbaniCw = buildCrosswalk("Odisha", "Phulbani", "");
  const matchingRef = {
    verificationState: "canonical_verified",
    level: "district",
    labelSnapshot: "Kandhamal",
    lineageSnapshot: [{ level: "state", labelSnapshot: "Odisha" }]
  };
  const ok = validateSignerAuthoritySelection({
    campaign: statewideCampaign,
    authorities: all147,
    selectedAuthorityId: "electoral-od-ac-084",
    locationReference: matchingRef,
    signerDistrict: "Phulbani",
    signerBlock: "",
    canonicalizeDistrict,
    crosswalk: phulbaniCw
  });
  assert.equal(ok.ok, true);
});

test("all 147 constituencies resolve cleanly as explicit verified authorities", () => {
  assert.equal(all147.length, 147);
  for (const rule of all147) {
    const cw = buildCrosswalk("Odisha", rule.district, "");
    const res = validateSignerAuthoritySelection({
      campaign: statewideCampaign,
      authorities: all147,
      selectedAuthorityId: rule.id,
      signerDistrict: rule.district,
      canonicalizeDistrict,
      crosswalk: cw
    });
    assert.equal(res.ok, true, `Failed for ${rule.constituencyCode} (${rule.district})`);
    assert.equal(res.selectedAuthorityId, rule.id);
    assert.equal(res.selectedAuthorityName, rule.name);
  }
});

test("split block (Barpali), urban (Bhubaneswar MC), and non-electoral / GSAA preserve contracts", () => {
  const barpali = buildCrosswalk("Odisha", "Bargarh", "Barpali");
  assert.deepEqual(
    validateSignerAuthoritySelection({ campaign: statewideCampaign, authorities: all147, selectedAuthorityId: "", crosswalk: barpali }),
    { ok: false, code: "authority_selection_required" }
  );
  assert.deepEqual(
    validateSignerAuthoritySelection({ campaign: statewideCampaign, authorities: all147, selectedAuthorityId: "electoral-od-ac-001", crosswalk: barpali }),
    { ok: false, code: "invalid_authority_recipient" }
  );
  assert.equal(
    validateSignerAuthoritySelection({ campaign: statewideCampaign, authorities: all147, selectedAuthorityId: "electoral-od-ac-003", crosswalk: barpali }).ok,
    true
  );

  const bmc = buildCrosswalk("Odisha", "Khordha", "Bhubaneswar Municipal Corporation");
  assert.equal(
    validateSignerAuthoritySelection({ campaign: statewideCampaign, authorities: all147, selectedAuthorityId: "electoral-od-ac-114", crosswalk: bmc }).ok,
    true
  );

  // Non-electoral & GSAA pass through untouched
  const collector = [{ id: "auth-dc", name: "District Collector, Khordha", district: "Khordha", level: "district" }];
  assert.deepEqual(
    validateSignerAuthoritySelection({ campaign: { authoritySelectionMode: "admin_enforced" }, authorities: collector, selectedAuthorityId: "" }),
    { ok: true, selectedAuthorityId: "", selectedAuthorityName: "" }
  );
  assert.deepEqual(
    validateSignerAuthoritySelection({ campaign: { authoritySelectionMode: "public_choice" }, authorities: [], selectedAuthorityId: "" }),
    { ok: true, selectedAuthorityId: "", selectedAuthorityName: "" }
  );
});
