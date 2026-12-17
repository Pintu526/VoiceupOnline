import test from "node:test";
import assert from "node:assert/strict";
import {
  executePaperActivationClaimFlow,
  ensurePaperClaimRewards,
  scrubPaperActivationTokenFromBrowserUrl,
  stripPaperActivationTokenFromPath
} from "../src/paperActivationClaim.ts";

const token = "vupac_" + "a".repeat(64);

test("token is stripped from post-claim navigation target", async () => {
  let navigated = "";
  const out = await executePaperActivationClaimFlow({
    activationToken: token,
    campaignPath: `/c/demo?confirm=${token}`,
    claimFn: async () => ({ claimed: true, supporterId: "s1", alreadyLinked: false }),
    onNavigate: (p) => { navigated = p; }
  });
  assert.equal(out.ok, true);
  assert.equal(navigated, "/c/demo");
  assert.ok(!navigated.includes("vupac_"));
});

test("failed claim does not navigate", async () => {
  let navigated = false;
  const out = await executePaperActivationClaimFlow({
    activationToken: token,
    campaignPath: "/c/demo",
    claimFn: async () => { throw new Error("voiceup:activation_token_invalid"); },
    onNavigate: () => { navigated = true; }
  });
  assert.equal(out.ok, false);
  assert.equal(navigated, false);
});

test("replay claim requiring re-signing is rejected", async () => {
  const out = await executePaperActivationClaimFlow({
    activationToken: token,
    campaignPath: "/c/demo",
    claimFn: async () => ({ claimed: true, supporterId: "s1", requiresReSigning: true }),
    onNavigate: () => assert.fail("must not navigate")
  });
  assert.equal(out.ok, false);
});

test("scrub removes confirm from visible URL, keeps other params", () => {
  let replaced = "";
  const win = {
    location: { href: `https://voiceup-staging.pages.dev/login?campaign=demo&campaignId=c1&confirm=${token}` },
    history: { replaceState: (_d, _t, u) => { replaced = u; } }
  };
  assert.equal(scrubPaperActivationTokenFromBrowserUrl(win), true);
  assert.equal(replaced, "/login?campaign=demo&campaignId=c1");
  assert.ok(!replaced.includes("confirm"));
});

test("scrub is a no-op without token or history", () => {
  assert.equal(scrubPaperActivationTokenFromBrowserUrl({ location: { href: "https://x.test/a?b=1" }, history: { replaceState() { assert.fail(); } } }), false);
  assert.equal(scrubPaperActivationTokenFromBrowserUrl({ location: { href: "https://x.test/a?confirm=1" } }), false);
  assert.equal(stripPaperActivationTokenFromPath("/c/x#frag"), "/c/x");
});


test("paper rewards run once only after confirmed claim and before navigation", async () => {
  const calls = [];
  const outcome = await executePaperActivationClaimFlow({
    activationToken: token, campaignPath: "/c/demo",
    claimFn: async () => ({ claimed: true, supporterId: "s1" }),
    afterClaim: async () => { calls.push("rewards"); await ensurePaperClaimRewards({ rpc: async name => { calls.push(name); return { error: null }; } }); },
    onNavigate: () => calls.push("navigate")
  });
  assert.equal(outcome.ok, true);
  assert.deepEqual(calls, ["rewards", "voiceup_fc_paper_ensure_my_rewards_v1", "navigate"]);
});

test("missing paper rewards RPC does not prevent confirmed activation", async () => {
  let navigated = false;
  const outcome = await executePaperActivationClaimFlow({
    activationToken: token, campaignPath: "/c/demo",
    claimFn: async () => ({ claimed: true, supporterId: "s1" }),
    afterClaim: async () => { assert.equal(await ensurePaperClaimRewards({ rpc: async () => ({ error: new Error("unavailable") }) }), false); },
    onNavigate: () => { navigated = true; }
  });
  assert.equal(outcome.ok, true);
  assert.equal(navigated, true);
});

test("unconfirmed claim or changed principal prevents rewards or navigation", async () => {
  let rewards = 0;
  const unconfirmed = await executePaperActivationClaimFlow({ activationToken: token, campaignPath: "/c/demo", claimFn: async () => ({ claimed: false, supporterId: "s1" }), afterClaim: async () => { rewards++; }, onNavigate: () => assert.fail() });
  assert.equal(unconfirmed.ok, false);
  assert.equal(rewards, 0);
  const switched = await executePaperActivationClaimFlow({ activationToken: token, campaignPath: "/c/demo", claimFn: async () => ({ claimed: true, supporterId: "s1" }), afterClaim: async () => { throw new Error("account changed"); }, onNavigate: () => assert.fail() });
  assert.equal(switched.ok, false);
});
