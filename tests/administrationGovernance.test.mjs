import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveEffectiveConfiguration, valueWithin, isValidConfigValue } from '../src/businessOs/governance/configurationContract.ts';
import { resolveEffectiveCapability } from '../src/businessOs/governance/capabilityInheritance.ts';
import {
  setApplicationAllocation,
  setPlatformPermission,
  parseCapabilityRows,
  loadApplicationCapabilities,
  parseConfigurationRows,
  parseGovernanceAuditRows,
  parseProviderRows,
  parseEngineApplicationRows
} from '../src/businessOs/governance/governanceClient.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const defs = [{ key: 'sms.enabled', kind: 'flag' }, { key: 'sms.daily_limit', kind: 'limit' }, { key: 'roles.assignable', kind: 'set' }];

test('ADM04: lower levels may only narrow; widening is ignored and reported', () => {
  const r = resolveEffectiveConfiguration(defs, [
    { level: 'platform', values: { 'sms.enabled': true, 'sms.daily_limit': 1000, 'roles.assignable': ['volunteer', 'coordinator'] } },
    { level: 'application', values: { 'sms.daily_limit': 500, 'roles.assignable': ['volunteer'] } },
    { level: 'workspace', values: { 'sms.daily_limit': 900, 'roles.assignable': ['volunteer', 'campaign_admin'] } },
    { level: 'campaign', values: { 'sms.daily_limit': 100 } }
  ]);
  assert.deepEqual(r.effective, { 'sms.enabled': true, 'sms.daily_limit': 100, 'roles.assignable': ['volunteer'] });
  assert.deepEqual(r.violations.map((v) => `${v.level}:${v.key}:${v.reason}`).sort(),
    ['workspace:roles.assignable:exceeds_upper_level', 'workspace:sms.daily_limit:exceeds_upper_level']);
});
test('ADM05/ADM04: disabled provider flag cannot be enabled below', () => {
  const r = resolveEffectiveConfiguration(defs, [
    { level: 'platform', values: { 'sms.enabled': false } },
    { level: 'application', values: { 'sms.enabled': true } },
    { level: 'campaign', values: { 'sms.enabled': true } }
  ]);
  assert.equal(r.effective['sms.enabled'], false);
  assert.equal(r.violations.length, 2);
});
test('default deny: no platform value, unknown or invalid or out-of-order input yields nothing', () => {
  const r = resolveEffectiveConfiguration(defs, [
    { level: 'application', values: { 'sms.enabled': true } },
    { level: 'platform', values: { 'sms.enabled': true } }
  ]);
  assert.deepEqual(r.effective, {});
  assert.ok(r.violations.every((v) => ['no_upper_value', 'layer_order'].includes(v.reason)));
  const r2 = resolveEffectiveConfiguration(defs, [
    { level: 'platform', values: { 'sms.daily_limit': 10, 'sms.enabled': 'yes', nope: true } },
    { level: 'application', values: { 'sms.daily_limit': -1 } }
  ]);
  assert.deepEqual(r2.effective, { 'sms.daily_limit': 10 });
  assert.deepEqual(r2.violations.map((v) => v.reason).sort(), ['invalid_value', 'invalid_value', 'unknown_key']);
});
test('value rules', () => {
  assert.equal(valueWithin('flag', false, true), false); assert.equal(valueWithin('flag', true, false), true);
  assert.equal(valueWithin('limit', 5, 5), true); assert.equal(valueWithin('limit', 5, 6), false);
  assert.equal(valueWithin('set', ['a'], []), true); assert.equal(valueWithin('set', ['a'], ['b']), false);
  for (const bad of [1.5, NaN, Infinity, -1, '5', null]) assert.equal(isValidConfigValue('limit', bad), false);
  assert.equal(isValidConfigValue('set', ['a', 'a']), false); assert.equal(isValidConfigValue('set', ['']), false);
});
test('role escalation prevention: delegated admin cannot grant roles outside the inherited set', () => {
  const r = resolveEffectiveConfiguration(defs, [
    { level: 'platform', values: { 'roles.assignable': ['volunteer'] } },
    { level: 'application', values: { 'roles.assignable': ['volunteer', 'platform_owner'] } }
  ]);
  assert.deepEqual(r.effective['roles.assignable'], ['volunteer']);
});
test('ADM05: every level must be exactly true; the first denial wins; lower cannot override', () => {
  const full = { platformPermitted: true, applicationAllocated: true, workspaceEntitled: true, campaignEnabled: true, provider: { declared: true, operational: true } };
  assert.deepEqual(resolveEffectiveCapability(full), { effective: true, deniedBy: null });
  const order = ['platform', 'application', 'workspace', 'campaign'];
  const keys = ['platformPermitted', 'applicationAllocated', 'workspaceEntitled', 'campaignEnabled'];
  keys.forEach((k, i) => assert.deepEqual(resolveEffectiveCapability({ ...full, [k]: false }), { effective: false, deniedBy: order[i] }));
  assert.equal(resolveEffectiveCapability({ ...full, platformPermitted: false, campaignEnabled: true }).deniedBy, 'platform');
  assert.deepEqual(resolveEffectiveCapability({}), { effective: false, deniedBy: 'platform' });
  for (const v of [undefined, null, 'true', 1]) assert.equal(resolveEffectiveCapability({ ...full, applicationAllocated: v }).effective, false);
});
test('provider readiness is enforced (declared and operational) unless explicitly not required', () => {
  const base = { platformPermitted: true, applicationAllocated: true, workspaceEntitled: true, campaignEnabled: true };
  for (const provider of [null, undefined, { declared: true, operational: false }, { declared: false, operational: true }])
    assert.deepEqual(resolveEffectiveCapability({ ...base, provider }), { effective: false, deniedBy: 'provider_readiness' });
  assert.equal(resolveEffectiveCapability(base, { requiresProvider: false }).effective, true);
});
test('cross-product isolation: capability rows only parse for valid shapes and never trust allocation without permission', () => {
  assert.deepEqual(parseCapabilityRows([{ capabilityKey: 'sms', platformPermitted: true, applicationAllocated: true }]).length, 1);
  assert.equal(parseCapabilityRows([{ capabilityKey: 'sms', platformPermitted: false, applicationAllocated: true }]).length, 0);
  assert.equal(parseCapabilityRows([{ capabilityKey: 'SMS!', platformPermitted: true, applicationAllocated: true }, null, 'x', {}]).length, 0);
  assert.deepEqual(parseCapabilityRows({ rows: [] }), []);
});
test('client adapter validates input before calling the server and fails closed', async () => {
  let calls = 0; const ok = async () => { calls += 1; return { data: null, error: null }; };
  assert.equal(await setApplicationAllocation(ok, 'engine', 'sms', true), true);
  assert.equal(await setPlatformPermission(ok, 'campaignos', 'sms', false), true);
  for (const [a, c, v] of [['Engine', 'sms', true], ['engine', '../x', true], ['engine', 'sms', 'true'], ['', 'sms', true]]) assert.equal(await setApplicationAllocation(ok, a, c, v), false);
  assert.equal(calls, 2);
  assert.equal(await setApplicationAllocation(async () => ({ data: null, error: { message: 'forbidden' } }), 'engine', 'sms', true), false);
  assert.equal(await setApplicationAllocation(async () => { throw new Error('x'); }, 'engine', 'sms', true), false);
  assert.deepEqual(await loadApplicationCapabilities(async () => ({ data: null, error: { code: '42501' } }), 'engine'), []);
});

test('static SQL: migrations are marked not executed, default-deny, RLS-forced, no browser grants', () => {
  const m1 = read('supabase/migrations/20261212010000_adm04_configuration_governance.sql');
  const m2 = read('supabase/migrations/20261212010100_adm05_capability_allocation.sql');
  const m3 = read('supabase/migrations/20261212010200_adm05_cp2_admission_gate.sql');
  for (const m of [m1, m2, m3]) { assert.match(m, /NOT EXECUTED/); assert.doesNotMatch(m, /grant [^;]*\sto\s[^;]*\b(anon|public)\b/i); assert.match(m, /^begin;|\nbegin;/m); }
  for (const t of ['voiceup_governance_config_keys', 'voiceup_governance_configuration', 'voiceup_governance_audit'])
    assert.match(m1, new RegExp(`alter table public\\.${t} force row level security`));
  assert.match(m2, /alter table public\.voiceup_governance_application_capability force row level security/);
  assert.match(m2, /check \(not application_allocated or platform_permitted\)/);
  assert.match(m2, /application_allocated and excluded\.platform_permitted/);
  assert.match(m1, /governance_exceeds_upper_level/);
  assert.match(m1, /up is null or not public\.voiceup_governance_value_within/);
  assert.match(m1, /not exists|a\.status = 'active' and \(a\.expires_at is null or a\.expires_at > now\(\)\)/);
  for (const fn of m1.match(/create function public\.voiceup_governance_\w+/g).concat(m2.match(/create function public\.voiceup_governance_\w+/g)))
    assert.ok(fn);
  assert.equal((m1.match(/security definer set search_path = pg_catalog, public/g) ?? []).length >= 3, true);
  assert.match(m2, /voiceup_governance_application_permits\(text,text\)[\s\S]*from public, anon, authenticated/);
  assert.doesNotMatch(m2, /grant execute[^;]*application_permits/);
  assert.match(m3, /rename to voiceup_cp2_admit_feature_internal_v1/);
  assert.match(m3, /governance_capability_not_allocated/);
});
test('static SQL: reuses existing tables, creates no duplicate role/provider/entitlement/geography tables', () => {
  const sql = ['20261212010000_adm04_configuration_governance', '20261212010100_adm05_capability_allocation', '20261212010200_adm05_cp2_admission_gate']
    .map((f) => read(`supabase/migrations/${f}.sql`)).join('\n');
  const created = [...sql.matchAll(/create table public\.(\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(created, ['voiceup_governance_application_capability', 'voiceup_governance_audit', 'voiceup_governance_config_keys', 'voiceup_governance_configuration']);
  assert.match(sql, /voiceup_cp2_feature_catalog/); assert.match(sql, /voiceup_application_admin_assignments/); assert.match(sql, /voiceup_is_platform_admin\(\)/);
});

test('platform restriction takes precedence over incompatible stored application configuration', () => {
  const m = read('supabase/migrations/20261212010000_adm04_configuration_governance.sql');
  assert.doesNotMatch(m, /governance_narrowing_conflict/);
  assert.match(m, /when public\.voiceup_governance_value_within\(k.kind, pl.value, ap.value\) then ap.value else pl.value/);
});
test('allocation gate is unconditional before legacy admission', () => {
  const m = read('supabase/migrations/20261212010200_adm05_cp2_admission_gate.sql');
  assert.match(m, /if not public\.voiceup_governance_application_permits/);
  assert.doesNotMatch(m, /voiceup_cp2_feature_policy/);
});

test('ADM04/ADM07 governance readers reject malformed server rows', () => {
  assert.deepEqual(parseConfigurationRows([
    { key: 'ai.daily_limit', kind: 'limit', platform: 100, application: 25, effective: 25, version: 2 },
    { key: 'bad', kind: 'object' }
  ]), [{ key: 'ai.daily_limit', kind: 'limit', platform: 100, application: 25, effective: 25, version: 2 }]);
  assert.equal(parseProviderRows([{ featureKey: 'sms', providerKey: 'msg91', declared: true, operational: true, updatedAt: '2026-12-12T00:00:00Z' }]).length, 1);
  assert.deepEqual(parseProviderRows([{ featureKey: 'sms', providerKey: 'msg91', declared: 'true' }]), []);
  assert.equal(parseGovernanceAuditRows([{ id: 'a', applicationId: 'engine', subjectKey: 'x', action: 'x', createdAt: '2026-12-12T00:00:00Z' }]).length, 1);
});

test('ADM06 Engine application persistence validates lifecycle and configuration', () => {
  const valid = {
    id: '00000000-0000-4000-8000-000000000001',
    applicationKey: 'topicwise',
    name: 'TopicWise',
    status: 'active',
    capabilities: ['crm'],
    configuration: { locale: 'en' },
    version: 1,
    updatedAt: '2026-12-12T00:00:00Z'
  };
  assert.deepEqual(parseEngineApplicationRows([valid]), [valid]);
  assert.deepEqual(parseEngineApplicationRows([{ ...valid, status: 'deleted' }]), []);
  assert.deepEqual(parseEngineApplicationRows([{ ...valid, configuration: [] }]), []);
});

test('ADM04/ADM07 extension migration remains server-only and auditable', () => {
  const migration = read('supabase/migrations/20261212020000_adm04_adm07_governance_extensions.sql');
  assert.match(migration, /NOT EXECUTED/);
  assert.match(migration, /force row level security/);
  assert.match(migration, /voiceup_governance_provider_readiness/);
  assert.match(migration, /voiceup_engine_applications/);
  assert.match(migration, /voiceup_governance_application_permits\('engine',capability\)/);
  assert.match(migration, /voiceup_governance_audit/);
  assert.doesNotMatch(migration, /grant [^;]*\sto\s[^;]*\b(anon|public)\b/i);
});
