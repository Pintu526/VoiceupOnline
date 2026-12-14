import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { createOdishaProfileSourceReader, discoverOdishaAnimalWelfareAuthority } from "../../supabase/functions/_shared/odishaAuthorityDiscovery.ts";
import { discoverPublicOfficeholderProfile, publicProfileFields } from "../../supabase/functions/_shared/publicOfficeholderProfiles.ts";
import { applyOdishaAuthorityDraft } from "../../src/businessOs/odishaAuthorityDraft.ts";

// Acceptance scope: the Gau Samman animal welfare objective and the existing
// Odisha LGD state identifier. A local fixture supplies the campaign boundary;
// every research field is populated by the same live algorithm as the Edge route.
const now = new Date();
const locationReference = {
  schemaVersion: "voiceup.location-reference/v1", verificationState: "canonical_verified",
  canonicalNodeId: "in-state-odisha", sourceDataset: "india-lgd", authority: "LGD",
  datasetVersion: "proof-fixture", officialCode: "21", labelSnapshot: "Odisha", level: "state", entityKind: "state",
  parents: [], lineageSnapshot: [], validation: { validatedAt: now.toISOString(), validatorVersion: "proof-fixture" }
};
const campaign = { title: "Goudhan.com — Gau Samman", objectives: "Cow protection and animal welfare", locationReference };
const responses = [];
const transport = async (url, options) => {
  const output = execFileSync(process.platform === "win32" ? "curl.exe" : "curl", [
    "--proto", "=https", "--connect-timeout", "4", "--max-time", "8", "-sS", "-w",
    // Keep the same identifying user-agent as the Edge reader.
    "\n%{http_code}\n%{content_type}", url.href
  ].concat(options?.headers?.["User-Agent"] ? ["--user-agent", options.headers["User-Agent"]] : []),
  { encoding: "utf8", maxBuffer: 650000 });
  const trailer = output.match(/\n(\d{3})\n([^\n]*)$/);
  if (!trailer) throw new Error("official_transport_failed");
  const body = output.slice(0, trailer.index);
  responses.push({ url: url.href, status: Number(trailer[1]), bytes: Buffer.byteLength(body), contentType: trailer[2] });
  return new Response(body, { status: Number(trailer[1]), headers: { "Content-Type": trailer[2] } });
};
let authorityMaster = [];
let discovery;
let cursor = 0;
let error;
const cells = [];
const workspaceId = "odisha-proof";
const jsx = (type, props) => ({ type, props: props ?? {} });
const context = vm.createContext({
  exports: {},
  require(name) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "react") return {
      useState(initial) {
        const i = cursor++;
        if (!(i in cells)) cells[i] = initial;
        return [cells[i], value => { cells[i] = value; }];
      },
      useEffect(effect) { const i = cursor++; if (!(i in cells)) cells[i] = effect(); },
      useRef(initial) { const i = cursor++; return cells[i] ??= { current: initial }; }
    };
    if (name.includes("useTranslation")) return { useTranslation: () => ({ t: key => key }) };
    if (name.includes("odishaAuthorityDraft")) return { applyOdishaAuthorityDraft };
    if (name.includes("publicOfficeholderProfiles")) return { publicProfileFields };
    if (name.includes("PublicOfficeholderProfileResults")) return { PublicOfficeholderProfileResults: "profile-results" };
    if (name.includes("backend")) return {
      getCurrentWorkspaceId: () => workspaceId,
      subscribeWorkspaceEditingContextInvalidation: () => () => {},
      authorityResearchWritesSupported: async () => true,
      discoverCampaignAuthority: async (w, id) => {
        assert.equal(w, workspaceId);
        assert.equal(id, "gau-samman-odisha-proof");
        try {
          discovery = await discoverOdishaAnimalWelfareAuthority(campaign, transport, now);
          if (process.argv.includes("--public-profile")) {
            const phone = discovery.fields.phone;
            discovery.publicProfile = await discoverPublicOfficeholderProfile({
              name: discovery.fields.officeholder.value, role: discovery.fields.designation.value, department: discovery.fields.department.value,
              departmentSource: discovery.fields.officeholder.evidence.sourceUrl,
              departmentPhone: phone ? { value: phone.value, sourceUrl: phone.evidence.sourceUrl } : undefined
            }, createOdishaProfileSourceReader(transport), now);
          }
        }
        catch (failure) { error = failure; throw failure; }
        return { discovery, locationReference };
      }
    };
    throw new Error(name);
  }
});
const componentSource = readFileSync(new URL("../../src/components/OdishaAuthorityDiscoveryPanel.tsx", import.meta.url), "utf8");
vm.runInContext(ts.transpileModule(componentSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
}).outputText, context);
function buttons() {
  cursor = 0;
  const found = [];
  function visit(value) {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object") return;
    if (value.type === "button") found.push(value);
    visit(value.props.children);
  }
  visit(context.exports.OdishaAuthorityDiscoveryPanel({
    workspaceId, campaign: { ...campaign, id: "gau-samman-odisha-proof", category: "Civic" }, authorities: authorityMaster,
    setAuthorities(update) { authorityMaster = update(authorityMaster); }
  }));
  return found;
}
const getButton = name => buttons().find(node => node.props.children === "authorityDiscovery." + name);
getButton("find").props.onClick();
await new Promise(setImmediate);
if (error) throw error;
assert.ok(getButton("confirm"), "The actual panel must show confirmation after live discovery");
assert.equal(authorityMaster.length, 0, "Research must stay separate before administrator confirmation");
assert.ok(discovery.fields.officeholder.value.trim());
assert.ok(discovery.fields.email?.value.endsWith("@nic.in"), "Expected the published institutional mailbox");
assert.ok(discovery.fields.officeAddress?.value.includes("Odisha"));
assert.equal(discovery.verifiedSources.includes(discovery.fields.email.evidence.sourceUrl), true);
getButton("confirm").props.onClick();
await new Promise(setImmediate);
const confirmed = authorityMaster;
assert.equal(confirmed.length, 1);
assert.equal(confirmed[0].intelligence.details.officeholder.value, discovery.fields.officeholder.value);
assert.equal(confirmed[0].email, discovery.fields.email.value);
if (process.argv.includes("--public-profile")) {
  const profile = confirmed[0].intelligence.publicProfile;
  assert.equal(profile.fields.assemblyProfile.status, "institutional");
  assert.equal(profile.fields.officialEmail.status, "verifiedIndividual");
  assert.equal(profile.fields.officeTelephone.status, "institutional");
  assert.ok(profile.constituency);
}
assert.equal(applyOdishaAuthorityDraft(confirmed, discovery, locationReference, "Civic", now).length, 1);
const result = { executedAt: now.toISOString(), campaign, responses, discovery, confirmed, deduplicatedCount: 1,
  appBoundary: "Actual Find and Confirm component handlers executed in a local React harness with live official HTTP retrieval and actual draft application. The campaign, authenticated transport boundary and persistence setter are fixture-scoped. Edge Auth, browser rendering and workspace persistence were not executed." };
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ responses, fields: Object.keys(discovery.fields), confirmedRows: confirmed.length,
  officeholder: discovery.fields.officeholder.value, profile: discovery.publicProfile }));
