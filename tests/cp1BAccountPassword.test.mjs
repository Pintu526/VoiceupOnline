import test from 'node:test';
import assert from 'node:assert/strict';
import { accountPasswordLogin, accountId } from '../supabase/functions/voiceup-account-password/logic.ts';
import { normalizeAccountId } from '../src/universalIdentity.ts';
import { loginSupporterWithIdentifier } from '../src/supporterAuth.ts';
const id = 'f504b227-06d8-4c38-9516-b487de2eb16a';
const user = { id: 'native-principal', email: 'owner@example.invalid', email_confirmed_at: '2026-12-08T00:00:00Z' };
const session = { access_token: 'native-access', refresh_token: 'native-refresh', user };
const resolved = { authUserId: user.id, kind: 'email', value: user.email };
function fixture(overrides = {}) {
  const calls = [];
  return { calls, deps: {
    admit: async value => { calls.push(['admit', value]); return true; },
    resolve: async value => { calls.push(['resolve', value]); return resolved; },
    signIn: async value => { calls.push(['native', value]); return session; },
    derivePassword: async () => 'derived-provider-password',
    dummyEmail: () => 'random@cp1-auth.internal.invalid', ...overrides
  } };
}
test('Account ID UUID normalization is exact and never reinterprets a phone or chosen ID', () => {
  for (const normalize of [accountId, normalizeAccountId]) {
    assert.equal(normalize(' ' + id.toUpperCase() + ' '), id);
    for (const value of ['6581234567', '+916581234567', 'chosen.user', id.replaceAll('-', ''), '{' + id + '}']) assert.equal(normalize(value), null);
  }
});
test('dependent Account ID login uses the server-derived provider credential and never the user password', async () => {
  const dependent = { ...resolved, passwordMode: 'dependent_peppered' };
  const f = fixture({ resolve: async () => dependent });
  assert.equal(await accountPasswordLogin({ accountId: id, password: 'own-password' }, f.deps), session);
  assert.deepEqual(f.calls.at(-1), ['native', { email: dependent.value, password: 'derived-provider-password' }]);
  const unavailable = fixture({ resolve: async () => dependent, derivePassword: async () => null });
  assert.equal(await accountPasswordLogin({ accountId: id, password: 'own-password' }, unavailable.deps), null);
  assert.equal(unavailable.calls.some(([name]) => name === 'native'), false);
});
test('Account ID password delegates unchanged password to GoTrue and returns its exact session', async () => {
  for (const contact of [resolved, { authUserId: user.id, kind: 'phone', value: '919876543210' }]) {
    const f = fixture({ resolve: async () => contact });
    assert.equal(await accountPasswordLogin({ accountId: id, password: 'own-password' }, f.deps), session);
    assert.deepEqual(f.calls.at(-1), ['native', { [contact.kind]: contact.value, password: 'own-password' }]);
  }
});
test('unknown IDs exercise native failure without exposing a resolver result', async () => {
  const f = fixture({ resolve: async () => null });
  assert.equal(await accountPasswordLogin({ accountId: id, password: 'own-password' }, f.deps), null);
  assert.deepEqual(f.calls.at(-1), ['native', { email: 'random@cp1-auth.internal.invalid', password: 'derived-provider-password' }]);
});
test('rate denial, password failure, wrong principal, missing tokens and changed eligibility fail closed', async () => {
  let count = 0;
  for (const overrides of [
    { admit: async () => false }, { signIn: async () => null },
    { signIn: async () => ({ ...session, user: { id: 'foreign' } }) },
    { signIn: async () => ({ ...session, refresh_token: '' }) },
    { resolve: async () => ++count === 1 ? resolved : null }
  ]) {
    const f = fixture(overrides); assert.equal(await accountPasswordLogin({ accountId: id, password: 'own-password' }, f.deps), null);
  }
});
test('browser installs only native tokens then independently verifies the same permanent principal', async () => {
  const calls = [];
  const client = {
    functions: { invoke: async (name, input) => { calls.push([name, input]); return { data: session, error: null }; } },
    auth: {
      setSession: async tokens => { calls.push(['setSession', tokens]); return { data: { user, session }, error: null }; },
      getUser: async () => ({ data: { user }, error: null }),
      signOut: async () => { calls.push(['signOut']); return { error: null }; }
    }
  };
  const result = await loginSupporterWithIdentifier(id, 'own-password', client);
  assert.equal(result.id, user.id); assert.equal(result.permanentAccountId, id);
  assert.deepEqual(calls[1], ['setSession', { access_token: session.access_token, refresh_token: session.refresh_token }]);
  client.auth.getUser = async () => ({ data: { user: { ...user, id: 'foreign' } }, error: null });
  await assert.rejects(loginSupporterWithIdentifier(id, 'own-password', client), /supporter_login_failed/);
  assert.deepEqual(calls.at(-1), ['signOut']);
});
