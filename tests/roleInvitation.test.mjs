import test from "node:test";
import assert from "node:assert/strict";
import { areasOf, forgetInvitation, hashOf, invitationAddress, invitationHere, newToken, readInvitation, stateOf, validAccountId } from "../src/organise/invitation.ts";

const link = { id: "11111111-2222-4333-8444-555555555555", token: "a".repeat(64), workspaceId: "w 1", campaignId: "c&1" };
test("the link brings the invitation back, and its secret never stands before the #", () => {
  const address = invitationAddress("https://voiceup.example", link), url = new URL(address);
  assert.deepEqual(readInvitation(url.hash), link);
  assert.equal(url.pathname + url.search, "/account");
  for (const bad of ["", "#", "#invitation=1.2&w=a&c=b", `#invitation=${link.id}.${"g".repeat(64)}&w=a&c=b`, `#invitation=${link.id}.${link.token}`]) assert.equal(readInvitation(bad), undefined, bad);
});
test("each secret is new and only its hash is sent when an invitation is made", async () => {
  assert.notEqual(newToken(), newToken()); assert.match(newToken(), /^[0-9a-f]{64}$/);
  assert.equal(await hashOf("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
test("the invitation waits while the person signs in, and is gone when it was answered", () => {
  const box = new Map(), store = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) };
  assert.deepEqual(invitationHere(new URL(invitationAddress("https://v.example", link)).hash, store), link);
  assert.deepEqual(invitationHere("", store), link); forgetInvitation(store); assert.equal(invitationHere("", store), undefined);
});
test("states and areas are told as the server keeps them", () => {
  const now = Date.parse("2026-12-26T00:00:00Z"), later = "2027-01-02T00:00:00Z";
  assert.equal(stateOf({ status: "pending", expires_at: later }, now), "waiting");
  assert.equal(stateOf({ status: "pending", expires_at: "2026-12-25T00:00:00Z" }, now), "over");
  assert.equal(stateOf({ status: "accepted", expires_at: later }, now), "accepted");
  assert.equal(stateOf({ status: "accepted", expires_at: later, consumed_by_application_id: "x" }, now), "used");
  assert.equal(stateOf({ status: "revoked", expires_at: later }, now), "taken_back");
  assert.deepEqual(areasOf({ state: "Odisha", district: "Puri", block: "", panchayat: "X" }), [["India"], ["India", "Odisha"], ["India", "Odisha", "Puri"]]);
  assert.equal(validAccountId(link.id), true); assert.equal(validAccountId("VU-12"), false);
});
