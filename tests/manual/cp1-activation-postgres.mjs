// Creates its OWN temporary cluster. Never connects to any configured project.
// Certifies the actual reservation/trigger SQL against PostgreSQL, not GoTrue.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const root = fileURLToPath(new URL("../../", import.meta.url));
const evidence = mkdtempSync(path.join(tmpdir(), "VoiceUp-CP1-cert-"));
const data = path.join(evidence, "pgdata");
const bin = process.env.CP1_PG_BIN ?? "C:/Program Files/PostgreSQL/17/bin";
const docker = process.argv.includes("--docker");
const container = `cp1-cert-${randomBytes(6).toString("hex")}`;
const executable = (name) => path.join(bin, process.platform === "win32" ? `${name}.exe` : name);
// No inherited project credentials, libpq targets, or service definitions.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG|SUPABASE|DATABASE_URL/i.test(key)));
const port = await new Promise((resolve, reject) => {
  const socket = net.createServer(); socket.once("error", reject);
  socket.listen(0, "127.0.0.1", () => { const value = socket.address().port; socket.close(() => resolve(value)); });
});
const database = `voiceup_cert_cp1_${randomBytes(6).toString("hex")}`;
const output = [];
function run(name, args) {
  let input;
  if (docker && name !== "docker") {
    const file = args.indexOf("-f");
    if (file >= 0) { input = readFileSync(args[file + 1], "utf8"); args = args.filter((_, index) => index !== file && index !== file + 1); }
    args = ["exec", "-i", container, name, ...args]; name = "docker";
  }
  const result = spawnSync(name === "docker" ? "docker" : executable(name), args, { input, env, cwd: evidence, encoding: "utf8", windowsHide: true, timeout: 60000 });
  output.push(result.stdout ?? "", result.stderr ?? "");
  if (result.error || result.status !== 0) throw new Error(`${name} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}
const address = docker ? [] : ["-h", "127.0.0.1", "-p", String(port)];
const connection = ["-X", "-v", "ON_ERROR_STOP=1", ...address, "-U", "cp1cert", "-d", database];
function sql(statement) { return run("psql", [...connection, "-At", "-c", statement]).trim(); }
function query(statement) {
  return new Promise((resolve, reject) => {
    const args = [...connection, "-At", "-c", statement];
    const child = spawn(docker ? "docker" : executable("psql"), docker ? ["exec", container, "psql", ...args] : args, { env, windowsHide: true });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; }); child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject); child.once("exit", (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr)));
  });
}
let started = false;
try {
  if (docker) {
    assert.match(run("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]), /^(npipe:|unix:)/);
    run("docker", ["image", "inspect", "postgres:17-alpine"]); // Cached only, never pull.
    run("docker", ["run", "--pull=never", "-d", "--network", "none", "--name", container,
      "-e", "POSTGRES_USER=cp1cert", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:17-alpine"]);
    started = true;
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      // The image briefly starts a temporary init server. Do not mistake that
      // server for the final post-init instance: it is intentionally restarted.
      const logs = spawnSync("docker", ["logs", container], { env, encoding: "utf8", windowsHide: true });
      const probe = spawnSync("docker", ["exec", container, "pg_isready", "-U", "cp1cert"], { env, windowsHide: true });
      if (probe.status === 0 && `${logs.stdout}${logs.stderr}`.includes("PostgreSQL init process complete; ready for start up.")) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.ok(ready, "isolated container must become ready");
    assert.equal(run("docker", ["inspect", "--format", "{{.HostConfig.NetworkMode}}", container]).trim(), "none");
  } else {
    run("initdb", ["-D", data, "-U", "cp1cert", "--auth=trust", "--no-locale", "--encoding=UTF8"]);
    run("pg_ctl", ["-D", data, "-l", path.join(evidence, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start"]);
    started = true;
  }
  run("createdb", [...address, "-U", "cp1cert", database]);
  assert.equal(sql("select current_database()"), database);
  if (!docker) assert.equal(path.normalize(sql("show data_directory")), path.normalize(realpathSync(data)));
  const source = readFileSync(path.join(root, "supabase/migrations/20261206010000_universal_identity_package_a.sql"), "utf8").replaceAll("\r\n", "\n");
  const table = (name) => source.match(new RegExp(`create table if not exists public\\.${name} \\([\\s\\S]*?\\n\\);`))[0];
  const fn = (name) => source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$function\\$;`))[0];
  const bootstrap = `create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.role() returns text language sql as $$ select current_setting('request.jwt.claim.role', true) $$;
create table auth.users (id uuid primary key, aud text, role text, email text, phone text, encrypted_password text,
 email_confirmed_at timestamptz, phone_confirmed_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}',
 email_change text, phone_change text);
${table("voiceup_accounts")}
${table("voiceup_account_identifiers")}
alter table public.voiceup_accounts add column password_finalization_reserved_at timestamptz;
${fn("voiceup_normalize_universal_identifier")}
${fn("voiceup_sync_auth_user_account")}
create trigger voiceup_sync_auth_user_account_trigger after insert or update of email, phone, email_confirmed_at, phone_confirmed_at
 on auth.users for each row execute function public.voiceup_sync_auth_user_account();`;
  writeFileSync(path.join(evidence, "bootstrap.sql"), bootstrap);
  run("psql", [...connection, "-f", path.join(evidence, "bootstrap.sql")]);
  run("psql", [...connection, "-f", path.join(root, "supabase/migrations/20261208020000_campaignos_account_activation_retry.sql")]);
  run("psql", [...connection, "-f", path.join(root, "tests/cp1AccountActivationCertification.sql")]);

  const id = "10000000-0000-4000-8000-000000000001";
  sql(`insert into auth.users(id,email,encrypted_password,email_confirmed_at,raw_app_meta_data)
    values('${id}','concurrent@example.invalid','initial-hash',now(),'{"voiceup_enrollment_pending":true}');`);
  const reserve = `begin; set local request.jwt.claim.role='service_role'; select public.voiceup_begin_password_finalization('${id}'); select pg_sleep(0.2); commit;`;
  const reservations = await Promise.all([query(reserve), query(reserve)]);
  const tokens = reservations.flatMap((result) => result.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? []);
  assert.equal(tokens.length, 1, "two real connections must yield exactly one reservation");
  output.push("PASS: two-connection reservation race produces exactly one winner\n");
  // Expiry without a replacement must reject a delayed provider write as well.
  sql(`update public.voiceup_accounts set password_finalization_reserved_at=clock_timestamp()-interval '31 seconds' where auth_user_id='${id}';`);
  let rejected = false;
  try {
    sql(`update auth.users set encrypted_password='late-hash', raw_app_meta_data='{"voiceup_enrollment_pending":false,"voiceup_enrollment_attempt":"${tokens[0]}"}' where id='${id}';`);
  } catch (error) { rejected = String(error).includes("voiceup:invalid_enrollment_attempt"); }
  assert.ok(rejected);
  assert.equal(sql(`select encrypted_password from auth.users where id='${id}'`), "initial-hash");
  output.push("PASS: expired provider update rejected without changing password\n");
  console.log("CP1 PostgreSQL reservation/trigger certification PASSED; GoTrue/provider integration remains unverified.");
} finally {
  if (started) {
    if (docker) {
      assert.match(container, /^cp1-cert-[0-9a-f]{12}$/);
      run("docker", ["rm", "-f", "-v", container]); // This runner's synthetic database only.
    } else run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  }
  writeFileSync(path.join(evidence, "certification.log"), output.join(""));
  console.log(`Evidence: ${evidence}`);
}
