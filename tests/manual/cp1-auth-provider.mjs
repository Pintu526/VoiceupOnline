// Real, cached GoTrue + PostgreSQL + SMTP certification with synthetic accounts.
// No Supabase project connections, published ports, image pulls or paid delivery.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, createHmac } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const suffix = randomBytes(6).toString("hex");
const network = `cp1-auth-${suffix}`;
const names = { db: `${network}-db`, auth: `${network}-auth`, mail: `${network}-mail` };
const evidence = mkdtempSync(path.join(tmpdir(), "VoiceUp-CP1-auth-"));
const images = { db: "postgres:17-alpine", auth: "public.ecr.aws/supabase/gotrue:v2.194.0",
  mail: "public.ecr.aws/supabase/mailpit:v1.30.2", client: "denoland/deno:2.9.6" };
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG|SUPABASE|DATABASE_URL/i.test(key)));
const output = [];
// Docker client defaults may inject host proxies. Synthetic credentials and
// fixture DNS must never go to those proxies, even on an internal network.
const noProxy = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]
  .flatMap(key => ["-e", `${key}=`]).concat(["-e", "NO_PROXY=*", "-e", "no_proxy=*"]);
const secret = randomBytes(48).toString("hex");
function jwt(role) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signing = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ role, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${signing}.${createHmac("sha256", secret).update(signing).digest("base64url")}`;
}
function docker(args, input) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", env, windowsHide: true, timeout: 60000 });
  if (result.status !== 0 || result.error) throw new Error(`Isolated Docker command failed (${args[0]}): ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim();
}
function sql(statement) {
  return docker(["exec", "-i", names.db, "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "cp1cert", "-d", "cp1"], statement);
}
function request(route, { method = "GET", body, token = jwt("service_role"), target = "auth" } = {}) {
  const url = target === "mail" ? `http://mail:8025${route}` : `http://auth:9999${route}`;
  const code = `const response = await fetch(${JSON.stringify(url)}, {...${JSON.stringify({ method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}) })},signal:AbortSignal.timeout(15000)});
    console.log(JSON.stringify({status:response.status,body:await response.json()}));`;
  return JSON.parse(docker(["run", "--init", "--pull=never", "--rm", "--network", network, ...noProxy, images.client, "eval",
    code]));
}
function pass(message) { output.push(`PASS: ${message}`); console.log(output.at(-1)); }
const started = [];
let createdNetwork = false;
try {
  assert.match(docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]), /^(npipe:|unix:)/);
  for (const image of Object.values(images)) docker(["image", "inspect", image]);
  docker(["network", "create", "--internal", network]); createdNetwork = true;
  assert.equal(docker(["network", "inspect", "--format", "{{.Internal}}", network]), "true");
  function start(key, settings) {
    docker(["run", "--init", "--pull=never", "-d", "--network", network, "--network-alias", key, "--name", names[key],
      ...noProxy, ...Object.entries(settings).flatMap(([name, value]) => ["-e", `${name}=${value}`]), images[key]]);
    started.push(names[key]);
    assert.equal(docker(["inspect", "--format", "{{len .HostConfig.PortBindings}}", names[key]]), "0");
  }
  start("db", { POSTGRES_USER: "cp1cert", POSTGRES_DB: "cp1", POSTGRES_HOST_AUTH_METHOD: "trust" });
  let ready = false;
  for (let count = 0; count < 100; count++) {
    const result = spawnSync("docker", ["exec", names.db, "pg_isready", "-U", "cp1cert"], { env, windowsHide: true });
    if (result.status === 0 && docker(["logs", names.db]).includes("PostgreSQL init process complete; ready for start up.")) { ready = true; break; }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(ready, "synthetic PostgreSQL must become ready");
  sql("create role anon; create role authenticated; create role service_role; create role postgres; create schema if not exists auth; alter role cp1cert set search_path = auth, public;");
  start("mail", {});
  start("auth", {
    GOTRUE_API_HOST: "0.0.0.0", GOTRUE_API_PORT: "9999", API_EXTERNAL_URL: "http://auth:9999",
    GOTRUE_SITE_URL: "http://localhost:4179", GOTRUE_DB_DRIVER: "postgres",
    GOTRUE_DB_DATABASE_URL: "postgres://cp1cert@db:5432/cp1?sslmode=disable", GOTRUE_DB_NAMESPACE: "auth",
    GOTRUE_JWT_SECRET: secret, GOTRUE_JWT_AUD: "authenticated", GOTRUE_JWT_EXP: "3600",
    GOTRUE_JWT_ADMIN_ROLES: "service_role", GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
    GOTRUE_EXTERNAL_EMAIL_ENABLED: "true", GOTRUE_EXTERNAL_PHONE_ENABLED: "false",
    GOTRUE_MAILER_AUTOCONFIRM: "false", GOTRUE_MAILER_SECURE_EMAIL_CHANGE_ENABLED: "true",
    GOTRUE_SMTP_HOST: "mail", GOTRUE_SMTP_PORT: "1025", GOTRUE_SMTP_ADMIN_EMAIL: "noreply@example.invalid",
    GOTRUE_RATE_LIMIT_EMAIL_SENT: "1000", GOTRUE_SMTP_MAX_FREQUENCY: "1s"
  });
  let health;
  for (let count = 0; count < 15; count++) {
    if (docker(["inspect", "--format", "{{.State.Running}}", names.auth]) !== "true") break;
    try { health = request("/health"); if (health.status === 200) break; } catch { /* Bounded startup retry. */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.equal(health?.status, 200, "cached GoTrue must become ready");
  pass("local GoTrue starts on an internal-only network with no published ports");

  const phoneLess = request("/admin/users", { method: "POST", body: { password: "Synthetic-chosen-password-30!", user_metadata: { chosen_user_id: "test_dependent" } } });
  output.push(`OBSERVATION: native chosen-ID-only admin creation HTTP ${phoneLess.status}; no alternative credential authority or synthetic verified email was introduced.`);
  console.log(output.at(-1));
  writeFileSync(path.join(evidence, "provider-capability.json"), JSON.stringify({ nativeChosenIdOnlyStatus: phoneLess.status,
    providerMessage: phoneLess.body.msg ?? phoneLess.body.message ?? phoneLess.body.error_description ?? null }, null, 2));

  if (process.argv.includes("--dependent-peppered-proof")) {
    const accountId = "11111111-2222-4333-8444-555555555555";
    const identifier = `d-${accountId}@cp1-auth.internal.invalid`;
    const password = "Synthetic-dependent-user-password-37!";
    const pepper = randomBytes(48).toString("hex");
    const providerPassword = `Vu1!${createHmac("sha256", pepper)
      .update(`voiceup-dependent-password-v1\0${accountId}\0${password}`).digest("base64url")}`;
    const account = request("/admin/users", { method: "POST", body: {
      email: identifier, password: providerPassword, email_confirm: true,
      app_metadata: { voiceup_dependent_principal: true, voiceup_internal_principal: true, voiceup_account_id: accountId }
    } });
    assert.equal(account.status, 200);
    const rawBypass = request("/token?grant_type=password", { method: "POST", token: jwt("anon"),
      body: { email: identifier, password } });
    assert.notEqual(rawBypass.status, 200, "raw dependent password must not authenticate at the native alias endpoint");
    const native = request("/token?grant_type=password", { method: "POST", token: jwt("anon"),
      body: { email: identifier, password: providerPassword } });
    assert.equal(native.status, 200); assert.equal(native.body.user.id, account.body.id);
    const refreshed = request("/token?grant_type=refresh_token", { method: "POST", token: jwt("anon"),
      body: { refresh_token: native.body.refresh_token } });
    assert.equal(refreshed.status, 200); assert.equal(refreshed.body.user.id, account.body.id);
    for (const unsupported of [{ username: accountId }, { user_id: accountId }]) {
      assert.equal(request("/token?grant_type=password", { method: "POST", token: jwt("anon"),
        body: { ...unsupported, password } }).status, 400);
    }
    pass("keyed Account ID boundary delegates verification and refresh to the same native GoTrue principal while raw alias password bypass fails");
    writeFileSync(path.join(evidence, "dependent-peppered-proof.json"), JSON.stringify({
      provider: images.auth, accountId, principal: account.body.id, rawAliasPasswordStatus: rawBypass.status,
      providerCredentialStatus: native.status, refreshStatus: refreshed.status, refreshedSamePrincipal: true,
      nativeUuidAndUsernameGrantStatus: 400
    }, null, 2));
  } else if (process.argv.includes("--internal-identifier-proof")) {
    const accountId = "cp1_dependent_fixture";
    const identifier = randomBytes(16).toString("hex") + "@cp1-auth.internal.invalid";
    const password = "Synthetic-internal-provider-password-37!";
    const account = request("/admin/users", { method: "POST", body: {
      email: identifier, password, email_confirm: true,
      app_metadata: { cp1_fixture_internal_identifier: true }
    } });
    assert.equal(account.status, 200);
    const accession = new Map([[accountId, { identifier, principal: account.body.id }]]);
    function resolvePassword(accountLogin, inputPassword) {
      const binding = accession.get(accountLogin);
      assert.ok(binding);
      return request("/token?grant_type=password", { method: "POST", token: jwt("anon"),
        body: { email: binding.identifier, password: inputPassword } });
    }
    const rejected = resolvePassword(accountId, "wrong-fixture-password");
    const signedIn = resolvePassword(accountId, password);
    assert.notEqual(rejected.status, 200);
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.user.id, account.body.id);
    const refreshed = request("/token?grant_type=refresh_token", { method: "POST", token: jwt("anon"),
      body: { refresh_token: signedIn.body.refresh_token } });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.user.id, account.body.id);
    pass("server-side Account ID resolution uses native password verification and refreshes the same principal");

    const claims = JSON.parse(Buffer.from(signedIn.body.access_token.split(".")[1], "base64url").toString());
    const providerUser = request("/user", { token: signedIn.body.access_token });
    const nativePasswordTokenExposesIdentifier = claims.email === identifier;
    const nativeUserExposesIdentifier = providerUser.body.email === identifier;
    assert.ok(nativePasswordTokenExposesIdentifier && nativeUserExposesIdentifier);
    const receipts = () => request("/api/v1/messages", { target: "mail", token: "" }).body.messages
      .filter(message => message.To?.some(recipient => recipient.Address === identifier)).length;

    const beforeRecovery = receipts();
    const recovery = request("/recover", { method: "POST", token: jwt("anon"), body: { email: identifier } });
    assert.equal(recovery.status, 200);
    const afterRecovery = receipts();
    assert.ok(afterRecovery > beforeRecovery);
    await new Promise(resolve => setTimeout(resolve, 1100));
    const otp = request("/otp", { method: "POST", token: jwt("anon"), body: { email: identifier, create_user: false } });
    const afterOtp = receipts();
    assert.equal(otp.status, 200);
    assert.ok(afterOtp > afterRecovery);
    pass("direct native recovery and OTP both send to the isolated SMTP sink for the internal identifier");

    const proof = {
      provider: images.auth, nativePasswordStatus: signedIn.status, wrongPasswordStatus: rejected.status,
      nativeRefreshStatus: refreshed.status, refreshedSamePrincipal: true,
      nativePasswordTokenExposesIdentifier, nativeUserExposesIdentifier,
      providerTreatsIdentifierAsConfirmedEmail: Boolean(providerUser.body.email_confirmed_at),
      directRecoveryStatus: recovery.status, recoveryReachedIsolatedSink: afterRecovery > beforeRecovery,
      directOtpStatus: otp.status, otpReachedIsolatedSink: afterOtp > afterRecovery
    };
    if (process.argv.includes("--guarded")) {
      sql(`create function public.cp1_guard_internal_contact() returns trigger language plpgsql as $$
        begin
          if old.raw_app_meta_data -> 'cp1_fixture_internal_identifier' = 'true'::jsonb
            and (new.recovery_token is distinct from old.recovery_token
              or new.confirmation_token is distinct from old.confirmation_token
              or new.email_change is distinct from old.email_change
              or new.phone_change is distinct from old.phone_change) then
            raise exception using errcode = '42501', message = 'CP1 internal credential cannot receive contact verification';
          end if;
          return new;
        end; $$;
        create trigger cp1_guard_internal_contact before update on auth.users
        for each row execute function public.cp1_guard_internal_contact();`);
      await new Promise(resolve => setTimeout(resolve, 1100));
      const guardedRecovery = request("/recover", { method: "POST", token: jwt("anon"), body: { email: identifier } });
      const guardedOtp = request("/otp", { method: "POST", token: jwt("anon"), body: { email: identifier, create_user: false } });
      const guardedAdminRecovery = request("/admin/generate_link", { method: "POST", body: { type: "recovery", email: identifier } });
      const guardedMailCount = receipts();
      const guardedPassword = resolvePassword(accountId, password);
      assert.equal(guardedMailCount, afterOtp);
      assert.notEqual(guardedAdminRecovery.status, 200);
      assert.equal(guardedPassword.status, 200);
      pass("native database guard blocks contact delivery and admin recovery for the reserved principal without blocking password login");

      const contactEmail = "cp1-ordinary-control@example.invalid";
      assert.equal(request("/admin/users", { method: "POST", body: { email: contactEmail, password, email_confirm: true } }).status, 200);
      assert.equal(request("/recover", { method: "POST", token: jwt("anon"), body: { email: contactEmail } }).status, 200);
      assert.ok(request("/api/v1/messages", { target: "mail", token: "" }).body.messages
        .some(message => message.To?.some(recipient => recipient.Address === contactEmail)));
      pass("ordinary verified email recovery still reaches the local sink with the reserved-principal guard");
      Object.assign(proof, { guardedRecoveryStatus: guardedRecovery.status, guardedOtpStatus: guardedOtp.status,
        guardedAdminRecoveryStatus: guardedAdminRecovery.status, guardedPasswordStatus: guardedPassword.status,
        guardedNewMessages: guardedMailCount - afterOtp, ordinaryRecoveryReachedSink: true });
    }
    writeFileSync(path.join(evidence, "internal-identifier-proof.json"), JSON.stringify(proof, null, 2));
  } else if (process.argv.includes("--capability-only") || process.argv.includes("--identifier-contract-only")) {
    if (process.argv.includes("--identifier-contract-only")) {
      const contractEmail = "identifier-contract@example.invalid", contractPassword = "Synthetic-contract-password-33!";
      const account = request("/admin/users", { method: "POST", body: { email: contractEmail, password: contractPassword,
        email_confirm: true, user_metadata: { chosen_user_id: "test_dependent" } } });
      assert.equal(account.status, 200);
      assert.equal(request("/token?grant_type=password", { method: "POST", token: jwt("anon"),
        body: { email: contractEmail, password: contractPassword } }).status, 200, "native email positive control");
      const results = [];
      for (const identifier of [{ username: "test_dependent" }, { user_id: account.body.id }]) {
        const response = request("/token?grant_type=password", { method: "POST", token: jwt("anon"), body: { ...identifier, password: contractPassword } });
        assert.equal(response.status, 400);
        results.push({ identifierKind: Object.keys(identifier)[0], status: response.status,
          message: response.body.msg ?? response.body.message ?? response.body.error_description ?? null });
      }
      writeFileSync(path.join(evidence, "native-identifier-contract.json"), JSON.stringify(results, null, 2));
      pass("native password grant accepts the correct email but rejects chosen username and permanent UUID inputs");
    }
    output.push("CAPABILITY-ONLY: no Business OS migration executed; lifecycle certification is separate.");
    console.log(output.at(-1));
  } else {
  // Bootstrap actual Business OS account sync/constraints after GoTrue creates
  // its real auth.users schema; no mock Auth row is used in this runner.
  const migration = readFileSync(new URL("../../supabase/migrations/20261206010000_universal_identity_package_a.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const table = name => migration.match(new RegExp(`create table if not exists public\\.${name} \\([\\s\\S]*?\\n\\);`))[0];
  const fn = name => migration.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$function\\$;`))[0];
  sql(`${table("voiceup_accounts")} ${table("voiceup_account_identifiers")}
    alter table public.voiceup_accounts add column password_finalization_reserved_at timestamptz;
    ${fn("voiceup_normalize_universal_identifier")} ${fn("voiceup_sync_auth_user_account")}
    create trigger voiceup_sync_auth_user_account_trigger after insert or update of email,phone,email_confirmed_at,phone_confirmed_at
    on auth.users for each row execute function public.voiceup_sync_auth_user_account();`);
  sql(readFileSync(new URL("../../supabase/migrations/20261208020000_campaignos_account_activation_retry.sql", import.meta.url), "utf8"));
  // Observe provider SQL ordering using booleans only. Never log hashes,
  // passwords, attempt IDs, bearer tokens or raw metadata.
  sql(`create function public.cp1_observe_provider_update() returns trigger language plpgsql as $$begin
    raise log 'CP1_STAGE password_changed=% attempt_present=% old_pending=% new_pending=%',
      new.encrypted_password is distinct from old.encrypted_password,
      new.raw_app_meta_data ? 'voiceup_enrollment_attempt',
      old.raw_app_meta_data ->> 'voiceup_enrollment_pending', new.raw_app_meta_data ->> 'voiceup_enrollment_pending';
    return new; end $$;
    create trigger aaa_cp1_observe before update of encrypted_password,raw_app_meta_data on auth.users
    for each row execute function public.cp1_observe_provider_update();`);
  const email = "primary@example.invalid";
  const password = "Synthetic-initial-password-27!";
  const created = request("/admin/users", { method: "POST", body: { email, password, email_confirm: false,
    app_metadata: { voiceup_enrollment_pending: true, preserved: "initial" } } });
  assert.equal(created.status, 200); const userId = created.body.id; assert.ok(userId);
  const before = sql(`select account_id from public.voiceup_accounts where auth_user_id='${userId}'`);
  assert.equal(request("/token?grant_type=password", { method: "POST", body: { email, password }, token: jwt("anon") }).status, 400);
  pass("unconfirmed provider account cannot password-login");
  const link = request("/admin/generate_link", { method: "POST", body: { type: "magiclink", email } });
  assert.equal(link.status, 200); assert.ok(link.body.hashed_token);
  const verified = request("/verify", { method: "POST", token: jwt("anon"), body: { type: "magiclink", token_hash: link.body.hashed_token } });
  assert.equal(verified.status, 200); assert.equal(verified.body.user.id, userId);
  let session = verified.body;
  const claims = JSON.parse(Buffer.from(session.access_token.split(".")[1], "base64url").toString());
  assert.ok(claims.amr.some(entry => entry.method === "otp" && typeof entry.timestamp === "number"));
  assert.notEqual(request("/verify", { method: "POST", token: jwt("anon"), body: { type: "magiclink", token_hash: link.body.hashed_token } }).status, 200);
  pass("provider returns fresh OTP AMR and rejects reuse of the consumed email token");

  const reserve = () => sql(`begin; set local request.jwt.claim.role='service_role'; select public.voiceup_begin_password_finalization('${userId}'); commit;`).split("\n").find(value => /^[a-f0-9-]{36}$/.test(value));
  const expiredAttempt = reserve(); assert.ok(expiredAttempt);
  const fingerprint = sql(`select md5(encrypted_password) from auth.users where id='${userId}'`);
  sql(`update public.voiceup_accounts set password_finalization_reserved_at=clock_timestamp()-interval '31 seconds' where auth_user_id='${userId}'`);
  const delayed = request(`/admin/users/${userId}`, { method: "PUT", body: { password: "Synthetic-delayed-password-32!",
    app_metadata: { voiceup_enrollment_pending: false, voiceup_enrollment_attempt: expiredAttempt } } });
  assert.notEqual(delayed.status, 200);
  assert.equal(sql(`select md5(encrypted_password) from auth.users where id='${userId}'`), fingerprint);
  assert.equal(sql(`select raw_app_meta_data->>'voiceup_enrollment_pending' from auth.users where id='${userId}'`), "true");
  pass("actual GoTrue delayed enrollment rolls back its password-first write when the reservation expires");
  const finalPassword = "Synthetic-permanent-password-28!";
  // Simulate another provider worker updating unrelated metadata after Edge's
  // read, then complete using the original reservation (real GoTrue SQL path).
  assert.equal(request(`/admin/users/${userId}`, { method: "PUT", body: { app_metadata: { preserved: "newer" } } }).status, 200);
  const attempt = reserve(); assert.ok(attempt);
  const finalized = request(`/admin/users/${userId}`, { method: "PUT", body: { password: finalPassword,
    app_metadata: { voiceup_enrollment_pending: false, voiceup_enrollment_attempt: attempt, preserved: "stale" } } });
  assert.equal(finalized.status, 200);
  const finalizedCurrent = request(`/admin/users/${userId}`);
  assert.equal(finalizedCurrent.body.app_metadata.preserved, "newer");
  assert.equal(finalizedCurrent.body.app_metadata.voiceup_enrollment_pending, false);
  assert.equal(finalizedCurrent.body.app_metadata.voiceup_enrollment_attempt, undefined);
  assert.equal(sql(`select password_finalization_write_transaction is null and password_finalization_write_attempt_id is null
    and password_finalization_write_reserved_at is null from public.voiceup_accounts where auth_user_id='${userId}'`), "t");
  assert.equal(sql(`select account_id from public.voiceup_accounts where auth_user_id='${userId}'`), before);
  const signedIn = request("/token?grant_type=password", { method: "POST", token: jwt("anon"), body: { email, password: finalPassword } });
  assert.equal(signedIn.status, 200); assert.equal(signedIn.body.user.id, userId); session = signedIn.body;
  pass("actual provider password finalization preserves locked metadata, permanent ID and password login");

  // Existing users can change their password using their own provider session.
  const changed = request("/user", { method: "PUT", token: session.access_token, body: { password: "Synthetic-changed-password-29!" } });
  assert.equal(changed.status, 200); assert.equal(changed.body.id, userId);
  pass("existing provider account can change password after enrollment without reservation");

  const secondEmail = "secondary@example.invalid";
  const requested = request("/user", { method: "PUT", token: session.access_token, body: { email: secondEmail } });
  assert.equal(requested.status, 200);
  const hashes = sql(`select email_change_token_new || ':' || email_change_token_current from auth.users where id='${userId}'`).split(":");
  assert.ok(hashes[0] && hashes[1], "secure provider email changes require both confirmation tokens");
  const partial = request("/verify", { method: "POST", token: jwt("anon"), body: { type: "email_change", token_hash: hashes[0] } });
  assert.equal(partial.status, 200);
  assert.ok(!partial.body.user || partial.body.user.id === userId, "partial provider responses cannot identify a foreign principal");
  assert.equal(request("/user", { token: session.access_token }).body.email, email, "new email alone cannot replace the current email");
  const confirmed = request("/verify", { method: "POST", token: jwt("anon"), body: { type: "email_change", token_hash: hashes[1] } });
  assert.equal(confirmed.status, 200);
  const afterLink = request("/user", { token: session.access_token });
  assert.equal(afterLink.body.id, userId); assert.equal(afterLink.body.email, secondEmail);
  assert.equal(sql(`select account_id from public.voiceup_accounts where auth_user_id='${userId}'`), before);
  pass("real provider dual-email confirmation preserves original session principal and permanent account ID");
  const conflict = request("/admin/users", { method: "POST", body: { email: "conflict@example.invalid", password, email_confirm: true } });
  assert.equal(conflict.status, 200);
  const conflictAttempt = request("/user", { method: "PUT", token: session.access_token, body: { email: "conflict@example.invalid" } });
  assert.notEqual(conflictAttempt.status, 200);
  assert.equal(request("/user", { token: session.access_token }).body.email, secondEmail);
  pass("real provider rejects a conflicting secondary email without merging accounts");

  const recovery = request("/admin/generate_link", { method: "POST", body: { type: "recovery", email: secondEmail } });
  assert.equal(recovery.status, 200);
  const recovered = request("/verify", { method: "POST", token: jwt("anon"), body: { type: "recovery", token_hash: recovery.body.hashed_token } });
  assert.equal(recovered.status, 200); assert.equal(recovered.body.user.id, userId);
  const recoveryClaims = JSON.parse(Buffer.from(recovered.body.access_token.split(".")[1], "base64url").toString());
  assert.ok(recoveryClaims.amr.some(entry => entry.method === "otp"));
  assert.equal(request("/user", { method: "PUT", token: recovered.body.access_token, body: { password: "Synthetic-recovered-password-31!" } }).status, 200);
  assert.notEqual(request("/verify", { method: "POST", token: jwt("anon"), body: { type: "recovery", token_hash: recovery.body.hashed_token } }).status, 200);
  pass("real provider recovery carries OTP AMR, resets the same principal and rejects token replay");

  console.log("Cached isolated Auth certification completed; live delivery, mobile, OAuth, browser and full RLS remain release gates.");
  }
} catch (error) {
  output.push(`FAIL: ${String(error.message).replaceAll(secret, "<redacted>")}`);
  throw error;
} finally {
  for (const name of started.reverse()) {
    assert.match(name, /^cp1-auth-[0-9a-f]{12}-(db|auth|mail)$/);
    if (name.endsWith("-auth")) {
      const logs = spawnSync("docker", ["logs", "--tail", "40", name], { env, encoding: "utf8", windowsHide: true, timeout: 10000 });
      writeFileSync(path.join(evidence, "auth-startup.log"), `${logs.stdout ?? ""}${logs.stderr ?? ""}`.replaceAll(secret, "<redacted>"));
    }
    if (name.endsWith("-db")) {
      const logs = spawnSync("docker", ["logs", name], { env, encoding: "utf8", windowsHide: true, timeout: 10000 });
      writeFileSync(path.join(evidence, "provider-update-order.log"), `${logs.stdout ?? ""}${logs.stderr ?? ""}`.split(/\r?\n/).filter(line => line.includes("CP1_STAGE")).join("\n"));
    }
    try { docker(["rm", "-f", "-v", name]); }
    catch { output.push(`CLEANUP BLOCKED: synthetic container ${name}; do not restart shared Docker automatically.`); process.exitCode = 1; }
  }
  if (createdNetwork) {
    assert.match(network, /^cp1-auth-[0-9a-f]{12}$/);
    try { docker(["network", "rm", network]); }
    catch { output.push(`CLEANUP BLOCKED: synthetic internal network ${network}.`); process.exitCode = 1; }
  }
  writeFileSync(path.join(evidence, "certification.log"), output.join("\n") + "\n");
  console.log(`Evidence: ${evidence}`);
}
