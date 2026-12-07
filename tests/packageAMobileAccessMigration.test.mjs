import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const original = readFileSync(new URL("../supabase/migrations/20261029010000_account_access_manifest_and_supporter_dashboard.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261207030000_package_a_mobile_account_access.sql", import.meta.url), "utf8");

test("forward access migration targets the installed guards exactly once and retains owner predicates", () => {
  const guards = [
    "if not found or v_actor_email = '' or v_email_confirmed_at is null then",
    "if not found or v_email_confirmed_at is null then",
    "'user', jsonb_build_object('id', v_actor_id, 'email', v_actor_email),"
  ];
  for (const guard of guards) {
    assert.equal(original.split(guard).length - 1, 1);
    assert.equal(migration.includes(guard), true);
  }
  const patched = original.replace(guards[0], "if not found or not public.voiceup_has_confirmed_login_identifier(v_actor_id) then")
    .replace(guards[1], "if not found or not public.voiceup_has_confirmed_login_identifier(v_actor_id) then");
  assert.equal(patched.includes("account.auth_user_id = v_actor_id"), true);
  assert.equal(patched.includes("account.id = p_account_id"), true);
  assert.equal(patched.includes("assignment.user_id = v_actor_id"), true);
  assert.equal(patched.includes("and member.active"), true);
  assert.match(migration, /raise exception 'Package A .*guard changed/);
});

test("historical identity bridge copies only established owner mappings without mutation of benefits", () => {
  assert.match(bridge, /from public\.voiceup_supporter_accounts ownership/);
  assert.match(bridge, /left join public\.voiceup_accounts account\s+on account\.auth_user_id = ownership\.auth_user_id/);
  assert.match(bridge, /left join public\.voiceup_campaign_identity_registry registry\s+on registry\.workspace_id = ownership\.workspace_id\s+and registry\.campaign_id = ownership\.campaign_id/);
  assert.doesNotMatch(bridge, /jsonb|voiceup_account_identifiers|email|phone|\bupdate\b|\bdelete\b/i);
  assert.match(bridge, /on conflict do nothing/);
  for (const field of ["account_id", "workspace_id", "campaign_id", "supporter_id"]) {
    assert.match(bridge, new RegExp(`link\\.${field} = required_link\\.${field}`));
  }
  assert.match(bridge, /link\.historical_campaign_slug = required_link\.normalized_slug/);
  assert.doesNotMatch(migration, /\b(?:update|delete from|truncate|drop table)\s+public\.(?:voiceup_supporter_accounts|voiceup_workspaces|voiceup_gp_|voiceup_supporter_benefit)/i);
  assert.doesNotMatch(migration, /grant\s+(?:insert|update|delete|all)\b/i);
});

const bridge = migration.match(/do \$historical_ownership_bridge\$([\s\S]*?)\$historical_ownership_bridge\$;/)?.[1];
assert.ok(bridge, "historical bridge must remain an atomic, fail-closed DO block");
const schema = readFileSync(new URL("../supabase/migrations/20261206010000_universal_identity_package_a.sql", import.meta.url), "utf8");
const linkSchema = schema.match(/create table if not exists public\.voiceup_account_supporter_links \(([\s\S]*?)\n\);/)[1];
const uniqueKeys = [...linkSchema.matchAll(/unique \(([^)]+)\)/g)].map((match) => match[1].split(/,\s*/));
assert.deepEqual(uniqueKeys, [["workspace_id", "campaign_id", "supporter_id"], ["account_id", "workspace_id", "campaign_id"]]);

// Offline fixture evaluation of the bridge's actual equality joins, projection,
// NULL guards, INSERT values and postcondition, using the declared unique keys.
// This is deliberately not a PostgreSQL execution or an SQL integration test.
function predicates(sql, aliases) {
  const terms = [...sql.matchAll(/(\w+)\.(\w+) = (\w+)\.(\w+)/g)];
  assert.ok(terms.length, "expected SQL equality predicates");
  return terms.every(([, lhs, left, rhs, right]) =>
    aliases[lhs]?.[left] != null && aliases[lhs][left] === aliases[rhs]?.[right]);
}

function backfill(state) {
  // Stage writes so an exception rolls the entire bridge back, like the DO block.
  const links = structuredClone(state.links);
  const joins = [...bridge.matchAll(/left join public\.(\w+) (\w+)\s+on ([\s\S]*?)(?=\s+left join|\s+order by)/g)];
  assert.equal(joins.length, 2);
  const projection = bridge.match(/select ([\s\S]*?)\s+from public\.voiceup_supporter_accounts/)[1].split(/,\s*/);
  const insert = bridge.match(/insert into public\.voiceup_account_supporter_links \(([\s\S]*?)\) values \(([\s\S]*?)\) on conflict do nothing/);
  assert.ok(insert);
  const columns = insert[1].trim().split(/,\s*/);
  const values = insert[2].trim().split(/,\s*/);
  const guards = [...bridge.matchAll(/if required_link\.(\w+) is null then\s+raise exception '([^']+)'/g)];
  assert.equal(guards.length, 2);
  const postcondition = bridge.match(/if not exists \([\s\S]*?where ([\s\S]*?)\) then\s+raise exception '([^']+)'/);
  assert.ok(postcondition);
  for (const ownership of state.ownership) {
    const aliases = { ownership };
    for (const [, table, alias, condition] of joins) {
      aliases[alias] = state[table].find((row) => predicates(condition, { ...aliases, [alias]: row }));
    }
    const required = Object.fromEntries(projection.map((expression) => {
      const [alias, field] = expression.trim().split(".");
      return [field, aliases[alias]?.[field]];
    }));
    for (const [, field, message] of guards) {
      if (required[field] == null) throw new Error(message);
    }
    const candidate = Object.fromEntries(columns.map((column, index) =>
      [column, required[values[index].split(".")[1]]]));
    if (!links.some((link) => uniqueKeys.some((key) => key.every((column) => link[column] === candidate[column])))) {
      links.push(candidate);
    }
    if (!links.some((link) => predicates(postcondition[1], { link, required_link: required }))) {
      throw new Error(postcondition[2]);
    }
  }
  return { ...structuredClone(state), links };
}

function fixture() {
  return {
    ownership: [{ auth_user_id: "auth-1", workspace_id: "tenant-1", campaign_id: "campaign-1", supporter_id: "historical-signer-1", claimed_at: "2026-10-25T00:00:00Z" }],
    voiceup_accounts: [{ auth_user_id: "auth-1", account_id: "permanent-1" }],
    voiceup_campaign_identity_registry: [{ workspace_id: "tenant-1", campaign_id: "campaign-1", normalized_slug: "canonical-slug" }],
    links: [],
    // Mutable JSON is intentionally absent: historical campaigns need not remain embedded.
    earnedBenefits: [{ supporter_id: "historical-signer-1", points: 150, certificate: "earned" }]
  };
}

test("canonical registry backfills exact historical ownership without embedded campaign JSON", () => {
  const state = fixture();
  const result = backfill(state);
  assert.deepEqual(result.links, [{
    account_id: "permanent-1", workspace_id: "tenant-1", campaign_id: "campaign-1",
    supporter_id: "historical-signer-1", historical_campaign_slug: "canonical-slug",
    linked_at: "2026-10-25T00:00:00Z", linked_by_auth_user_id: "auth-1"
  }]);
  assert.deepEqual(result.ownership, state.ownership);
  assert.deepEqual(result.earnedBenefits, state.earnedBenefits);
});

test("missing or cross-tenant registry entries fail closed, never silently skip", () => {
  for (const registry of [[], [{ workspace_id: "other-tenant", campaign_id: "campaign-1", normalized_slug: "canonical-slug" }],
    [{ workspace_id: "tenant-1", campaign_id: "other-campaign", normalized_slug: "canonical-slug" }]]) {
    const state = fixture();
    state.voiceup_campaign_identity_registry = registry;
    assert.throws(() => backfill(state), /historical campaign registry entry missing/);
    assert.deepEqual(state.links, []);
  }
});

test("missing permanent account fails without deriving ownership from identifiers", () => {
  const state = fixture();
  state.voiceup_accounts = [];
  assert.throws(() => backfill(state), /historical owner account missing/);
  assert.deepEqual(state.links, []);
});

test("both unique-key conflicts and canonical slug conflicts abort without ownership transfer", () => {
  const canonical = backfill(fixture()).links[0];
  for (const conflict of [{ account_id: "another-owner" }, { supporter_id: "another-signer" }, { historical_campaign_slug: "conflicting-slug" }]) {
    const state = fixture();
    state.links = [{ ...canonical, ...conflict, link_id: "keep-link", linked_at: "keep-timestamp" }];
    const before = structuredClone(state);
    assert.throws(() => backfill(state), /historical owner conflict/);
    assert.deepEqual(state, before);
  }
});

test("repeat-safe backfill preserves existing link IDs, timestamps, owners and earned benefits exactly", () => {
  const state = backfill(fixture());
  state.links[0].link_id = "existing-permanent-link";
  state.links[0].linked_at = "original-link-timestamp";
  state.links[0].linked_by_auth_user_id = "original-link-actor";
  assert.deepEqual(backfill(state), state);
});

test("unrepresentable historical mappings abort the entire backfill, not just one required link", () => {
  const state = fixture();
  state.ownership.push({ ...state.ownership[0], supporter_id: "second-historical-signer" });
  const before = structuredClone(state);
  assert.throws(() => backfill(state), /historical owner conflict/);
  assert.deepEqual(state, before);
});
