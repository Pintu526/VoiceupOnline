import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as research from "../src/businessOs/authorityIntelligence.ts";
import * as appeal from "../src/businessOs/individualAppeal.ts";
import { readOfficialAuthorityMetadata } from "../src/businessOs/officialAuthorityMetadata.ts";
import {
  authorityEvidenceStatus, authorityIntelligenceFields, readAuthorityDetail, updateAuthorityIntelligence
} from "../src/businessOs/authorityIntelligence.ts";
import { buildIndividualAppealLetter, getIndividualAppealRecipient } from "../src/businessOs/individualAppeal.ts";

const authority = { id: "office", name: "District office", position: "District officer", department: "Public Works",
  email: "routing@example.org", phone: "", address: "", state: "Fixture", district: "Fixture" };
const today = new Date("2026-12-13T12:00:00Z");
const evidence = { sourceUrl: "https://agency.example.org/directory", retrievedOn: "2026-12-12" };

test("missing fields stay blank and sourced research stays separate from public routing", () => {
  assert.equal(authorityEvidenceStatus(readAuthorityDetail(authority, "whatsapp")), "missing");
  const next = updateAuthorityIntelligence(authority, {
    email: { value: "research@example.org", evidence },
    responsibilities: { value: "District roads", evidence }
  }, today);
  assert.equal(next.email, authority.email);
  assert.deepEqual(readAuthorityDetail(next, "email"), { value: "research@example.org", evidence });
  assert.equal(authorityEvidenceStatus(readAuthorityDetail(next, "email")), "sourceRecorded");
  assert.equal(next.id, authority.id);
  assert.equal(next.district, authority.district);
  assert.equal(authority.intelligence, undefined);
});

test("officeholder changes preserve the previous name and evidence and drop an inherited photograph", () => {
  const first = updateAuthorityIntelligence(authority, {
    officeholder: { value: "Previous holder", evidence },
    photograph: { value: "https://agency.example.org/previous.jpg", evidence }
  }, today);
  const replaced = updateAuthorityIntelligence(first, { officeholder: { value: "Current holder", evidence } }, today);
  assert.equal(replaced.intelligence.officeholderHistory.length, 1);
  const [historical] = replaced.intelligence.officeholderHistory;
  assert.deepEqual(historical.officeholder, { value: "Previous holder", evidence });
  assert.equal(historical.photograph.value, "https://agency.example.org/previous.jpg");
  assert.equal(readAuthorityDetail(replaced, "photograph").value, "");
  const corrected = updateAuthorityIntelligence(replaced, { officeholder: { value: "Current holder", evidence } }, today);
  assert.equal(corrected.intelligence.officeholderHistory.length, 1);
});

test("invalid and future evidence, malformed email and non-HTTPS endpoints fail before state changes", () => {
  for (const detail of [
    { value: "Person", evidence: { ...evidence, retrievedOn: "2026-12-14" } },
    { value: "Person", evidence: { ...evidence, retrievedOn: "2026-02-30" } },
    { value: "Person", evidence: { ...evidence, sourceUrl: "https://localhost.local/directory" } },
    { value: "Person", evidence: { ...evidence, sourceUrl: "https://user:pass@agency.example.org/" } },
    { value: "Person", evidence: { ...evidence, sourceUrl: "https://127.0.0.1/" } }
  ]) assert.throws(() => updateAuthorityIntelligence(authority, { officeholder: detail }, today), /^Error: officeholder$/);
  assert.throws(() => updateAuthorityIntelligence(authority, { website: { value: "javascript:void(0)" } }, today), /^Error: website$/);
  assert.throws(() => updateAuthorityIntelligence(authority, { email: { value: "bad email" } }, today), /^Error: email$/);
});

test("operator-supplied official metadata proposes only matching institutional fields with source evidence", () => {
  const office = { "@type": "GovernmentOrganization", name: authority.name,
    url: "https://agency.example.org/", email: "office@example.org", telephone: "+91 12345 67890",
    address: { addressRegion: authority.state, addressLocality: authority.district },
    employee: { "@type": "Person", name: "Unrelated personal contact", email: "private@example.org" } };
  const discover = value => readOfficialAuthorityMetadata(authority, evidence.sourceUrl, evidence.retrievedOn, JSON.stringify(value), today);
  assert.deepEqual(discover(office).email, { value: office.email, evidence });
  assert.equal(discover(office).phone.value, office.telephone);
  assert.equal(discover(office).officeholder, undefined);
  assert.ok(!JSON.stringify(discover(office)).includes("private@example.org"));
  assert.equal(authority.email, "routing@example.org");
  assert.deepEqual(discover({ ...office, address: { ...office.address, addressRegion: "Other state" } }), {});
  assert.deepEqual(discover({ ...office, "@type": "Person" }), {});
  assert.deepEqual(discover({ ...office, url: "https://different.example.org/" }), {});
  assert.deepEqual(discover({ "@graph": [office, office] }), {});
});

test("individual letters require an exact locally available recipient and a verified participation in the same campaign", () => {
  const signer = { campaignId: "campaign", status: "verified", selectedAuthorityId: "office" };
  assert.equal(getIndividualAppealRecipient([authority], signer, "other-campaign"), null);
  assert.equal(getIndividualAppealRecipient([authority], { ...signer, status: "pending" }, "campaign"), null);
  assert.equal(getIndividualAppealRecipient([], signer, "campaign"), null);
  assert.equal(getIndividualAppealRecipient([{ ...authority, name: "New Authority" }], signer, "campaign"), null);
  assert.deepEqual(getIndividualAppealRecipient([authority], signer, "campaign"), {
    name: authority.name, department: authority.department, position: authority.position, email: authority.email
  });
  const privateAuthority = {
    ...authority,
    phone: "9999999999",
    intelligence: { details: { notes: { value: "PRIVATE_RESEARCH_NOTE", evidence } }, officeholderHistory: [] }
  };
  const safe = getIndividualAppealRecipient([privateAuthority], signer, "campaign");
  assert.equal("phone" in safe, false);
  assert.equal("intelligence" in safe, false);
});

test("the reviewed download contains only the office, authorised contact details, reviewed wording and the explicitly included name", () => {
  const input = { recipient: authority, campaignTitle: "Safer roads", appeal: "Please repair the footpath." };
  const anonymous = buildIndividualAppealLetter(input);
  assert.equal(anonymous, "District office\nDistrict officer\nPublic Works\nrouting@example.org\n\nSafer roads\n\nPlease repair the footpath.\n");
  const withPrivate = buildIndividualAppealLetter({
    ...input,
    recipient: { ...authority, phone: "9999999999", intelligence: { details: { notes: { value: "PRIVATE_RESEARCH_NOTE" } } } }
  });
  assert.ok(!withPrivate.includes("9999999999"));
  assert.ok(!withPrivate.includes("PRIVATE_RESEARCH_NOTE"));
  assert.ok(buildIndividualAppealLetter({ ...input, includedName: "Supporter name" }).endsWith("\n\nSupporter name\n"));
});

test("all editor fields and letter actions have nonempty English, Hindi and Odia copy", () => {
  const keys = ["title", "publicOnly", "source", "retrievedOn", "sourceRecorded", "saveUnavailable", ...authorityIntelligenceFields];
  for (const language of ["en", "hi", "or"]) {
    const locale = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${language}.json`, import.meta.url), "utf8"));
    for (const key of keys) assert.ok(locale.authorityIntelligence[key]?.trim(), `${language}:${key}`);
    for (const key of ["title", "help", "content", "includeName", "preview", "download"]) assert.ok(locale.individualAppeal[key]?.trim(), `${language}:${key}`);
  }
});

function runComponent(component, props, environment = {}) {
  const cells = [];
  let cursor = 0;
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const context = vm.createContext({
    exports: {}, Error,
    require(name) {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useState(initial) {
          const i = cursor++;
          if (!(i in cells)) cells[i] = initial;
          return [cells[i], value => { cells[i] = value; }];
        },
        useRef(initial) { const i = cursor++; return cells[i] ??= { current: initial }; }
      };
      if (name.includes("useTranslation")) return { useTranslation: () => ({ t: key => key }) };
      if (name.endsWith("/i18n/phrases")) return { here: x => x, tell: x => x, phrase: (_, x) => x };
      if (name.includes("authorityIntelligence")) return research;
      if (name.includes("officialAuthorityMetadata")) return { readOfficialAuthorityMetadata };
      if (name.includes("PublicOfficeholderProfileResults")) return { PublicOfficeholderProfileResults: "public-profile-results" };
      if (name.includes("IndividualAppealConsent")) return { IndividualAppealConsent: "consent-panel" };
      if (name.includes("individualAppealConsent")) return { individualLetterConsentVersion: "individual-letter-v1" };
      if (name.includes("individualAppeal")) return appeal;
      if (name.endsWith("/ai/campaignTextProvider")) return { hasCloudflareTextProvider: () => false };
      if (name.includes("backend")) return environment.backend;
      throw new Error(name);
    },
    ...environment
  });
  const source = readFileSync(new URL(`../src/components/${component}.tsx`, import.meta.url), "utf8");
  vm.runInContext(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
  }).outputText, context);
  return () => {
    cursor = 0;
    const root = context.exports[component](props);
    const nodes = [];
    const visit = node => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== "object") return;
      nodes.push(node);
      visit(node.props.children);
    };
    visit(root);
    return nodes;
  };
}

test("the actual editor only applies research after the server confirms its public projection guard", async () => {
  let protectedProjection = false;
  const applied = [];
  const render = runComponent("AuthorityIntelligenceEditor", { authority, onApply: (...args) => applied.push(args) }, {
    backend: { authorityResearchWritesSupported: async () => protectedProjection },
    // Model the browser's successful controls, including the prefilled legacy inputs.
    FormData: class {
      get(key) { return key === "officeholder" ? "New officeholder" : readAuthorityDetail(authority, key).value; }
    }
  });
  const submit = () => render().find(node => node.type === "form").props.onSubmit({ preventDefault() {}, currentTarget: {} });
  await submit();
  assert.equal(applied.length, 0);
  assert.ok(render().some(node => node.props.children === "authorityIntelligence.saveUnavailable"));
  protectedProjection = true;
  await submit();
  assert.equal(applied.length, 1);
  assert.equal(applied[0][0].intelligence.details.officeholder.value, "New officeholder");
  assert.equal(applied[0][1], authority);
});

test("the actual letter download uses the displayed preview and only includes the name after opt-in", async () => {
  const downloads = [];
  let content;
  const link = { click() { downloads.push({ filename: this.download, content }); }, remove() {} };
  const render = runComponent("IndividualAppealLetter", { recipient: authority, campaignTitle: "Safer roads", appeal: "Original wording", supporterName: "Private name" }, {
    Blob,
    URL: { createObjectURL(blob) { content = blob; return "blob:fixture"; }, revokeObjectURL() {} },
    document: { createElement: () => link, body: { append() {} } },
    window: { setTimeout: callback => callback() }
  });
  const preview = () => render().find(node => node.type === "textarea" && node.props.readOnly).props.value;
  const download = () => render().find(node => node.type === "button").props.onClick();
  assert.ok(!preview().includes("Private name"));
  assert.equal(downloads.length, 0);
  render().find(node => node.type === "textarea" && !node.props.readOnly).props.onChange({ target: { value: "Reviewed wording" } });
  render().find(node => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
  download();
  assert.equal(downloads[0].filename, "voiceup-individual-appeal.txt");
  assert.equal(await downloads[0].content.text(), preview());
  assert.match(preview(), /Reviewed wording\n\nPrivate name/);
  // The fuller letter keeps the same promise: no name before the box is ticked, in the signature block too.
  render().find(node => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: false } });
  render().find(node => node.type === "textarea" && !node.props.readOnly && node.props.value === "").props.onChange({ target: { value: "A specific request" } });
  assert.match(preview(), /A specific request/);
  assert.ok(!preview().includes("Private name"));
  render().find(node => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
  assert.match(preview(), /SIGNATURE\nPrivate name/);
  render().find(node => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: false } });
  assert.ok(!preview().includes("Private name"));
});
