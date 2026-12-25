import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../src/backend.ts", import.meta.url), "utf8"
);

const start = source.indexOf(
  "// Ignore top-level JSON property ordering"
);
assert.ok(start >= 0, "Autosave guard missing");

const guard = source.slice(
  start,
  source.indexOf("const { data, error, response }", start)
);

assert.match(guard, /keys\.every/);
assert.match(guard, /return "unchanged";/);

const executable = guard
  .replace(" as Record<string, unknown>", "")
  .replace(" as unknown as Record<string, unknown>", "");

const shouldSave = new Function(
  "baseline", "state", executable + "\nreturn \"saved\";"
);

const original = {
  organization: { id: "workspace-org" },
  campaigns: [{ id: "campaign-1", title: "Original" }],
  signers: []
};

const requiresSave = (state) =>
  shouldSave({ clientState: original }, state) === "saved";

test("identical state skips persistence", () => {
  assert.equal(requiresSave(structuredClone(original)), false);
});

test("a server-only signing retry ledger does not trigger an editor write", () => {
  const baseline = { clientState: { ...original, publicParticipationIdempotency: [{ key: "synthetic" }] } };
  assert.equal(shouldSave(baseline, original), "unchanged");
  assert.equal(shouldSave(baseline, { ...original, campaigns: [] }), "saved");
  assert.equal(shouldSave(baseline, { ...original, signers: [{ id: "new" }] }), "saved");
  assert.equal(shouldSave(baseline, { ...original, publicParticipationIdempotency: [] }), "saved");
  assert.equal(baseline.clientState.publicParticipationIdempotency.length, 1);
});

test("reordered top-level properties skip persistence", () => {
  assert.equal(requiresSave({
    signers: [],
    campaigns: original.campaigns,
    organization: original.organization
  }), false);
});

test("campaign title edits require persistence", () => {
  assert.equal(requiresSave({
    ...original,
    campaigns: [{ id: "campaign-1", title: "Updated" }]
  }), true);
});

test("new supporter requires persistence", () => {
  assert.equal(requiresSave({
    ...original,
    signers: [{ id: "supporter-1" }]
  }), true);
});

test("campaign removal requires persistence", () => {
  assert.equal(requiresSave({
    ...original, campaigns: []
  }), true);
});

test("added field requires persistence", () => {
  assert.equal(requiresSave({
    ...original, auditLogs: []
  }), true);
});

test("removed field requires persistence", () => {
  const { signers, ...remaining } = original;
  assert.equal(requiresSave(remaining), true);
});

test("organization changes are not treated as unchanged", () => {
  assert.equal(requiresSave({
    ...original, organization: { id: "different-org" }
  }), true);
});

test("organization identity guard precedes no-op guard", () => {
  const identity = source.lastIndexOf(
    "Workspace save blocked: organization identity mismatch.",
    start
  );
  assert.ok(identity >= 0 && identity < start);
});
