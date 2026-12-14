import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source = readFileSync(new URL('../src/backend.ts', import.meta.url), 'utf8');
test('administrative discovery uses existing Supabase client and validated transport', () => {
  assert.match(source, /export async function loadAdministrativeAdmission\(portal: AdministrativePortal\): Promise<AdministrativeAdmission \| null> \{\s*try \{\s*const client = requireSupabase\(\);\s*return await discoverAdministrativeAdmission\(portal, \(name, options\) =>\s*client\.functions\.invoke<unknown>\(name, options\)\s*\);\s*\} catch \{\s*return null;/);
});
