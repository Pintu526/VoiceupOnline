import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveDependentProviderPassword,
  internalAliasForAccount,
  normalizeDependentChosenId,
  normalizePermanentAccountId,
  validDependentPassword
} from '../supabase/functions/voiceup-dependent-account/logic.ts';

const accountId = '11111111-2222-4333-8444-555555555555';
const pepper = 'p'.repeat(32);

test('dependent identifiers are narrow and aliases are deterministic non-deliverable addresses', () => {
  assert.equal(normalizePermanentAccountId(accountId.toUpperCase()), accountId);
  assert.equal(normalizePermanentAccountId('not-an-account'), null);
  assert.equal(normalizeDependentChosenId(' Child.One '), 'child.one');
  assert.equal(normalizeDependentChosenId('x'), null);
  assert.equal(internalAliasForAccount(accountId), `d-${accountId}@cp1-auth.internal.invalid`);
});

test('dependent credential transform is deterministic, account-bound, keyed, and not the raw password', async () => {
  const password = 'correct horse battery';
  const first = await deriveDependentProviderPassword(accountId, password, pepper);
  assert.equal(first, await deriveDependentProviderPassword(accountId, password, pepper));
  assert.notEqual(first, password);
  assert.notEqual(first, await deriveDependentProviderPassword('21111111-2222-4333-8444-555555555555', password, pepper));
  assert.notEqual(first, await deriveDependentProviderPassword(accountId, password, 'q'.repeat(32)));
  assert.match(first, /^Vu1![A-Za-z0-9_-]{43}$/);
});

test('dependent passwords and pepper fail closed at their boundaries', async () => {
  assert.equal(validDependentPassword('short'), false);
  assert.equal(validDependentPassword('x'.repeat(12)), true);
  assert.equal(validDependentPassword('x'.repeat(129)), false);
  await assert.rejects(deriveDependentProviderPassword(accountId, 'x'.repeat(12), 'short'));
});
