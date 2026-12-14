import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalPublicSigningPhone as canonical } from "../supabase/functions/voiceup-public-signing/phone.ts";

test("equivalent Indian phone formats share a canonical key", () => {
  for (const value of ["9876543210", "+91 98765 43210", "919876543210", "09876543210"]) assert.equal(canonical(value), "+919876543210");
});
test("invalid or ambiguous phones cannot become canonical matches", () => {
  for (const value of ["", "unknown", "12345678", "+910987654321"]) assert.equal(canonical(value), null);
  assert.notEqual(canonical("+44 7700 900123"), canonical("9876543210"));
});
test("review duplicate suggestion uses canonical non-null keys and campaign fence", () => {
  const source = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");
  assert.ok(source.includes('if (signer.campaignId !== item.campaignId) return false;'));
  assert.ok(source.includes('reviewPhone !== null && reviewPhone === canonicalPublicSigningPhone(signer.phone)'));
});
