// The invitation screens' own calls against the real tables and functions of 20261210101300/101400, in an in-process database.
// Stand-in: workspaces, accounts, who is signed in (a setting) and who may review (one account). No network, no hosted database.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadPglite } from "./support/pncDbFixture.mjs";
import { createSupabaseRoleManagementService } from "../src/businessOs/roles/supabaseRoleService.ts";
import { areasOf, hashOf, newToken, stateOf } from "../src/organise/invitation.ts";

const lib = await loadPglite(), skip = lib ? false : "PGlite not available (set PGLITE_DIR)";
const team = "00000000-0000-4000-8000-0000000000a1", anita = "00000000-0000-4000-8000-0000000000b1", other = "00000000-0000-4000-8000-0000000000c1";
const foundation = readFileSync(new URL("../supabase/migrations/20261210101300_organise_role_management_foundation.sql", import.meta.url), "utf8");
const commands = readFileSync(new URL("../supabase/migrations/20261210101400_organise_role_management_commands.sql", import.meta.url), "utf8");
const command = (name) => { const at = commands.indexOf(`create or replace function public.${name}(`), body = commands.indexOf("$$", at); assert.ok(at >= 0, name); return commands.slice(at, commands.indexOf("$$;", body + 2) + 3); };
const table = (name) => { const at = foundation.indexOf(`create table public.${name} (`); assert.ok(at >= 0, name); return foundation.slice(at, foundation.indexOf("\n);", at) + 3); };

async function setup() {
  const db = new lib.PGlite({ extensions: { pgcrypto: lib.pgcrypto } });
  await db.exec(`create schema auth; create table auth.users(id uuid primary key); create table public.voiceup_workspaces(id text primary key); create table public.voiceup_accounts(account_id uuid primary key);
    insert into public.voiceup_workspaces values ('ws'); insert into public.voiceup_accounts values ('${team}'),('${anita}'),('${other}');
    create function public.voiceup_organise_current_account_id() returns uuid language sql stable as $$ select nullif(current_setting('test.account', true), '')::uuid $$;
    create function public.voiceup_organise_can_review(text, text) returns boolean language sql stable as $$ select public.voiceup_organise_current_account_id() = '${team}'::uuid $$;`);
  await db.exec(table("voiceup_role_policies")); const policy = foundation.indexOf("insert into public.voiceup_role_policies"); await db.exec(foundation.slice(policy, foundation.indexOf(";", policy) + 1));
  for (const name of ["voiceup_role_invitations", "voiceup_role_audit", "voiceup_role_notification_events"]) await db.exec(table(name));
  const once = foundation.indexOf("create unique index voiceup_role_invitation_active_recipient_idx"); await db.exec(foundation.slice(once, foundation.indexOf(";", once) + 1));
  await db.exec("create table public.voiceup_role_assignments(workspace_id text, campaign_id text, account_id uuid, role_id text, status text, jurisdiction_path text[])");
  for (const name of ["voiceup_organise_path_contains", "voiceup_create_role_invitation", "voiceup_accept_role_invitation", "voiceup_revoke_role_invitation"]) await db.exec(command(name));
  const as = (account) => createSupabaseRoleManagementService({ rpc: async (name, args) => { await db.query("select set_config('test.account', $1, false)", [account]); const keys = Object.keys(args);
    try { const { rows } = await db.query(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(", ")}) r`, Object.values(args)); return { data: rows[0]?.r ?? null, error: null }; } catch (error) { return { data: null, error }; } } });
  const row = async (id) => (await db.query("select * from public.voiceup_role_invitations where invitation_id = $1", [id])).rows[0];
  return { db, as, row };
}
const invite = async (service, token, account = anita) => { const path = areasOf({ state: "Odisha", district: "Puri" }).at(-1); return service.createInvitation({ workspaceId: "ws", campaignId: "c", roleId: "coordinator", accountId: account, jurisdictionId: path[0], jurisdictionPath: path, tokenHash: await hashOf(token), expiresAt: new Date(Date.now() + 864e5).toISOString(), operationId: crypto.randomUUID() }); };

test("only the invited account with the secret from the link can accept, once", { skip }, async () => {
  const { as, row } = await setup(), token = newToken(), id = await invite(as(team), token);
  assert.equal(stateOf(await row(id)), "waiting"); assert.deepEqual((await row(id)).jurisdiction_path, ["India", "Odisha", "Puri"]); assert.notEqual((await row(id)).token_hash, token);
  const accept = async (account, secret, version = 1) => as(account).acceptInvitation({ invitationId: id, tokenHash: await hashOf(secret), expectedVersion: version, operationId: crypto.randomUUID() });
  await assert.rejects(accept(other, token), /acceptance_invalid/); await assert.rejects(accept(anita, newToken()), /acceptance_invalid/); await assert.rejects(accept(anita, token, 2), /stale/);
  await accept(anita, token); assert.equal(stateOf(await row(id)), "accepted"); await assert.rejects(accept(anita, token, 2), /acceptance_invalid/);
});
test("somebody without the right cannot invite, a second open invitation is refused, and one that was taken back cannot be accepted", { skip }, async () => {
  const { as, row } = await setup(), token = newToken();
  await assert.rejects(invite(as(other), token), /invitation_forbidden/);
  const id = await invite(as(team), token); await assert.rejects(invite(as(team), newToken()), /duplicate|unique/i);
  const back = { invitationId: id, expectedVersion: 1, reason: "Taken back by the team", operationId: crypto.randomUUID() };
  await assert.rejects(as(anita).revokeInvitation(back), /revocation_forbidden/); await as(team).revokeInvitation(back); assert.equal(stateOf(await row(id)), "taken_back");
  await assert.rejects(as(anita).acceptInvitation({ invitationId: id, tokenHash: await hashOf(token), expectedVersion: 2, operationId: crypto.randomUUID() }), /acceptance_invalid/);
  await invite(as(team), newToken());
});
