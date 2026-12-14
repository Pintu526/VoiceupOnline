// Account IDs are existing permanent account UUIDs, never an Auth email alias.
// Password verification and the returned access/refresh tokens belong to GoTrue.
export const accountId = (value: unknown): string | null => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
export interface ResolvedAccount {
  authUserId: string;
  kind: 'email' | 'phone';
  value: string;
  passwordMode?: 'native' | 'dependent_peppered';
}
export interface NativeSession { access_token: string; refresh_token: string; user: { id: string }; [key: string]: unknown }
export async function accountPasswordLogin(input: unknown, dependencies: {
  admit(id: string): Promise<boolean>;
  resolve(id: string): Promise<ResolvedAccount | null>;
  signIn(credentials: { email?: string; phone?: string; password: string }): Promise<NativeSession | null>;
  derivePassword(id: string, password: string): Promise<string | null>;
  dummyEmail(): string;
}): Promise<NativeSession | null> {
  const body = input as { accountId?: unknown; password?: unknown } | null;
  const id = accountId(body?.accountId);
  if (!id || typeof body?.password !== 'string' || body.password.length < 1 || body.password.length > 128) return null;
  if (!await dependencies.admit(id)) return null;
  const derivedPassword = await dependencies.derivePassword(id, body.password);
  const resolved = await dependencies.resolve(id);
  // Unknown/disabled accounts also exercise native password verification. No
  // resolver result, Auth error or provider identifier is exposed publicly.
  if (resolved?.passwordMode === 'dependent_peppered' && !derivedPassword) return null;
  const providerPassword = resolved?.passwordMode === 'dependent_peppered'
    ? derivedPassword!
    : resolved
      ? body.password
      : derivedPassword ?? body.password;
  const credentials = resolved
    ? { [resolved.kind]: resolved.value, password: providerPassword }
    : { email: dependencies.dummyEmail(), password: providerPassword };
  const session = await dependencies.signIn(credentials);
  if (!resolved || !session?.access_token || !session.refresh_token || session.user?.id !== resolved.authUserId) return null;
  const after = await dependencies.resolve(id);
  if (!after || after.authUserId !== resolved.authUserId || after.kind !== resolved.kind ||
      after.value !== resolved.value || after.passwordMode !== resolved.passwordMode) return null;
  return session;
}
