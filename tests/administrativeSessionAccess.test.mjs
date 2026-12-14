import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source = readFileSync(new URL('../supabase/functions/_shared/administrativeSessionAccess.ts', import.meta.url),'utf8');
test('adapter uses verified auth and existing owner lookup',()=>{
  assert.match(source,/verifiedUser: \(\) => getUser\(req\)/);
  assert.match(source,/isPlatformAdmin\(createAdminClient\(\), accountId\)/);
  assert.match(source,/return resolveAdministrativeSession\(scope,/);
});
test('adapter restricts assignment query and propagates lookup errors',()=>{
  assert.match(source,/\.from\('voiceup_application_admin_assignments'\)/);
  assert.match(source,/\.eq\('account_id', accountId\)\s*\.eq\('application_id', applicationId\)\s*\.maybeSingle\(\)/);
  assert.match(source,/if \(error\) throw new Error/);
  assert.doesNotMatch(source,/req\.(json|text|formData)\(|validateCustomerSession/);
});
