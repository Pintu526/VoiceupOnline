import assert from "node:assert/strict";
import test from "node:test";
import { createVoiceupClientRegistry, usesManualAuthCallback } from "../src/voiceupSupabaseClient.ts";

test("shared registry creates one client for both consumers and rejects a different project", () => {
  const created = [];
  const registry = createVoiceupClientRegistry((url, key, options) => {
    const client = { url, key, options };
    created.push(client);
    return client;
  });
  const backend = registry("https://example.test", "public-key", "/c/example");
  const supporter = registry("https://example.test", "public-key", "/c/example");
  assert.strictEqual(backend, supporter);
  assert.equal(created.length, 1);
  assert.deepEqual(backend.options.auth, {
    storageKey: "voiceup-auth-session-v2",
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: "pkce"
  });
  assert.throws(() => registry("https://other.test", "public-key", "/"), /configuration changed/);
  assert.throws(() => registry("https://example.test", "other-key", "/"), /configuration changed/);
});

test("dedicated confirmation and recovery pages retain manual callback exchange", () => {
  for (const pathname of ["/supporter-email-confirmed.html", "/supporter-reset-password.html"]) {
    const registry = createVoiceupClientRegistry((_url, _key, options) => options);
    assert.equal(usesManualAuthCallback(pathname), true);
    assert.equal(registry("https://example.test", "public-key", pathname).auth.detectSessionInUrl, false);
  }
});

test("campaign and ordinary application routes retain automatic Google callback handling", () => {
  for (const pathname of ["/c/gau-samman-ahvaan-abhiyan", "/login", "/app", "/admin"]) {
    const registry = createVoiceupClientRegistry((_url, _key, options) => options);
    assert.equal(usesManualAuthCallback(pathname), false);
    assert.equal(registry("https://example.test", "public-key", pathname).auth.detectSessionInUrl, true);
  }
});
