import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceAuthEventGuard } from "../src/workspaceAuthEventGuard.ts";

const session = (id = "user-a", token = "token-a") => ({
  user: { id },
  access_token: token
});

test("restored session followed by identical sign-in does not invalidate", () => {
  const guard = createWorkspaceAuthEventGuard();
  assert.equal(guard("INITIAL_SESSION", session()), false);
  assert.equal(guard("SIGNED_IN", session()), false);
  assert.equal(guard("SIGNED_IN", session()), false);
});

test("first sign-in invalidates", () => {
  const guard = createWorkspaceAuthEventGuard();
  assert.equal(guard("SIGNED_IN", session()), true);
});

test("different authenticated principal invalidates", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", session());
  assert.equal(guard("SIGNED_IN", session("user-b")), true);
});

test("changed credentials on sign-in invalidate", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", session());
  assert.equal(guard("SIGNED_IN", session("user-a", "token-b")), true);
});

test("logout invalidates and subsequent login revalidates", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", session());
  assert.equal(guard("SIGNED_OUT", null), true);
  assert.equal(guard("SIGNED_IN", session()), true);
});

test("user updates always invalidate", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", session());
  assert.equal(guard("USER_UPDATED", session()), true);
});

test("password recovery always invalidates", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", session());
  assert.equal(guard("PASSWORD_RECOVERY", session()), true);
});

test("missing credentials are not treated as redundant sign-in", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", null);
  assert.equal(guard("SIGNED_IN", null), true);
});

test("token refresh updates the comparison baseline", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", session());
  const refreshed = session("user-a", "token-b");
  assert.equal(guard("TOKEN_REFRESHED", refreshed), false);
  assert.equal(guard("SIGNED_IN", refreshed), false);
});

test("identity loss during session refresh invalidates", () => {
  const guard = createWorkspaceAuthEventGuard();
  guard("INITIAL_SESSION", session());
  assert.equal(guard("TOKEN_REFRESHED", null), true);
});