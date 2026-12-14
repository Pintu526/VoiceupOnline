import test from "node:test";
import assert from "node:assert/strict";
import { canStartAdministrativeLogin as guard } from "../src/businessOs/roles/administrativeLoginSession.ts";
const session = { userId: "a" }, user = { id: "a", email: "a@example.test" };
for (const [name, s, u, email, expected] of [
 ["empty", null, null, "a@example.test", true],
 ["unverified", session, null, "a@example.test", false],
 ["missing session", null, user, "a@example.test", false],
 ["mismatch", session, {...user,id:"b"}, "a@example.test", false],
 ["other account", session, user, "b@example.test", false],
 ["same account", session, user, " A@example.test ", true],
 ["anonymous", session, {id:"a",is_anonymous:true}, "a@example.test", true],
 ["missing identity", session, {}, "a@example.test", false]
]) test(name, () => assert.equal(guard(s,u,email),expected));
