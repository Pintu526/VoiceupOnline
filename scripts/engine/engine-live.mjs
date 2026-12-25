// VoiceUp Engine on one computer with a database that stays: start it, work, stop it, start it again and everything is still there.
// Packed by pack-engine.mjs into a folder that needs only Node.js. It listens on this computer alone, reaches no other service, and takes
// pretend payments only. Sign-in is a list of people, so it is for a rehearsal at one desk, not for the internet.
//
//   node server.mjs [--data <folder>] [--port 4350] [--no-browser] [--sample <file.sql>] [--put-back <name of a copy, or latest>]
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { randomBytes, randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { functionCaller, serveEngine } from "./runtime-server.mjs";

const here = dirname(fileURLToPath(import.meta.url)), arg = (name, other) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : other; };
const port = Number(arg("port", "4350")), root = resolve(arg("data", join(here, "..", "data"))), cluster = join(root, "database"), note = join(root, "local.json"), setup = join(here, "setup"), stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, "");
const say = (text) => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${text}`);
if (Number(process.versions.node.split(".")[0]) < 20) { console.error("Node.js 20 or newer is needed."); process.exit(1); }
mkdirSync(root, { recursive: true });

const free = (want) => new Promise((ok) => { const s = createServer(); s.once("error", () => ok(want ? free(0) : 0)); s.listen({ port: want, host: "127.0.0.1", exclusive: true }, () => { const { port: p } = s.address(); s.close(() => ok(p)); }); });
if (await free(port) !== port) { console.error(`Port ${port} is in use. Is it already running? Open http://127.0.0.1:${port}/local`); process.exit(1); }

// A first start that was cut short is put aside, never used half-made and never deleted.
let known = existsSync(note) ? JSON.parse(readFileSync(note, "utf8")) : null;
if (existsSync(cluster) && !known?.ready) { const aside = join(root, `unfinished-${stamp()}`); renameSync(cluster, aside); say(`An unfinished first start was put aside in ${aside}`); known = null; }
const first = !known;
if (first) known = { password: randomBytes(18).toString("base64url"), ready: false };

const connectTo = async (p) => { const c = new pg.Client({ host: "127.0.0.1", port: p, user: "postgres", password: known.password, database: "postgres" }); c.on("error", () => {}); await c.connect(); return c; };
// Going back to a copy: what is there now is put aside, never deleted.
const back = arg("put-back"); if (back) {
  const from = join(root, "copies"), all = existsSync(from) ? readdirSync(from).filter((x) => /^\d{8}T\d{4}$/.test(x)).sort() : [], name = back === "latest" ? all.at(-1) : all.find((x) => x === back);
  if (!name) { console.error(all.length ? `There is no copy ${back}. There are: ${all.join(", ")}` : "There are no copies yet."); process.exit(1); } if (existsSync(join(cluster, "postmaster.pid"))) { console.error("Close the other window first: the database is still in use."); process.exit(1); }
  const aside = join(root, `before-putting-back-${stamp()}`); if (existsSync(cluster)) renameSync(cluster, aside); cpSync(join(from, name), cluster, { recursive: true }); say(`The copy ${name} was put back. What was there is in ${aside}`);
}
const steps = readdirSync(setup).filter((f) => f.endsWith(".sql")).length; if (existsSync(cluster) && process.platform !== "win32") chmodSync(cluster, 0o700);
let server, dbPort, admin;
const pidFile = join(cluster, "postmaster.pid");
if (!first && existsSync(pidFile)) { // left running by a window that was closed
  const lines = readFileSync(pidFile, "utf8").split(/\r?\n/), p = Number(lines[3]), alive = () => { try { process.kill(Number(lines[0]), 0); return true; } catch (e) { return e.code === "EPERM"; } };
  try { admin = await connectTo(p); dbPort = p; say("The database was still running and is used again."); }
  // Nobody answers and no such program runs: the computer or the window was switched off. PostgreSQL repairs itself from its own log at the start.
  catch { if (!alive()) rmSync(pidFile, { force: true }); }
}
if (!admin) {
  if (!first) { // a cold copy before opening, at most every six hours and before every newer package, the last five kept
    const copies = join(root, "copies"); mkdirSync(copies, { recursive: true }); const have = readdirSync(copies).filter((x) => /^\d{8}T\d{4}$/.test(x)).sort(), last = have.at(-1), age = last ? Date.now() - Date.parse(`${last.slice(0, 4)}-${last.slice(4, 6)}-${last.slice(6, 8)}T${last.slice(9, 11)}:${last.slice(11, 13)}Z`) : Infinity;
    if ((age > 6 * 36e5 || known.steps !== steps) && !existsSync(join(copies, stamp()))) { cpSync(cluster, join(copies, stamp()), { recursive: true }); for (const old of have.slice(0, Math.max(0, have.length - 4))) rmSync(join(copies, old), { recursive: true, force: true }); say("A copy of the database was put in the folder copies."); }
  }
  dbPort = await free(0); const log = [];
  server = new EmbeddedPostgres({ databaseDir: cluster, user: "postgres", password: known.password, port: dbPort, persistent: true, initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "max_connections=120"], onLog: (m) => { log.push(String(m)); if (log.length > 200) log.shift(); }, onError: (m) => log.push(String(m)) });
  if (first) { say("First start: making an empty database. This takes about a minute."); writeFileSync(note, JSON.stringify(known)); await server.initialise(); }
  try { await server.start(); } catch (e) { console.error(`The database did not start: ${e?.message ?? "it stopped"}\n${log.slice(-15).join("")}`); process.exit(1); }
  admin = await connectTo(dbPort);
}

// Every step of the database, in order, once. A newer package brings only what is new.
await admin.query("CREATE SCHEMA IF NOT EXISTS kept; CREATE TABLE IF NOT EXISTS kept.step (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now()); CREATE TABLE IF NOT EXISTS kept.person (id uuid PRIMARY KEY, name text UNIQUE NOT NULL, label text NOT NULL, email text UNIQUE NOT NULL, platform boolean NOT NULL DEFAULT false, owner boolean NOT NULL DEFAULT false, n integer GENERATED ALWAYS AS IDENTITY)");
const done = new Set((await admin.query("SELECT name FROM kept.step")).rows.map((r) => r.name));
for (const name of readdirSync(setup).filter((f) => f.endsWith(".sql")).sort()) if (!done.has(name)) { await admin.query(readFileSync(join(setup, name), "utf8")); await admin.query("INSERT INTO kept.step (name) VALUES ($1)", [name]); if (!first) say(`Added ${name}`); }

// A ready-made practice business, only into a database that was made a moment ago.
const sample = arg("sample"); if (first && sample) { await admin.query(readFileSync(resolve(sample), "utf8")); say("The sample business was put in."); }
const as = async (role, id = "") => { const c = await connectTo(dbPort); await c.query(`SET ROLE ${role}`); await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]); return c; };
const people = new Map(), join1 = async (p) => { people.set(p.id, { ...p, client: await as("authenticated", p.id) }); return people.get(p.id); };
/** An account and, for somebody who may own a SaaS business, a workspace. Nothing else exists for them. */
async function add({ name, email, owner = false, platform = false }) {
  const label = String(name ?? "").trim().slice(0, 80), mail = String(email ?? "").trim().toLowerCase(); if (!label || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new Error("Write a name and an email address."); if (people.size >= 60) throw new Error("No more than 60 people here.");
  if ([...people.values()].some((p) => p.email === mail)) throw new Error("This email address is already in the list.");
  const id = randomUUID(), base = label.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "person", short = [...people.values()].some((p) => p.name === base) ? `${base}-${id.slice(0, 4)}` : base;
  await admin.query("BEGIN");
  try {
    await admin.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, mail]); await admin.query("INSERT INTO public.voiceup_accounts (auth_user_id) VALUES ($1)", [id]);
    if (platform) await admin.query("INSERT INTO public.organization_members (user_id, email, role) VALUES ($1, $2, 'platform_owner')", [id, mail]);
    if (owner || platform) { await admin.query("INSERT INTO public.voiceup_workspaces (id) VALUES ($1)", [`ws-${short}`]); await admin.query("INSERT INTO public.voiceup_workspace_members (workspace_id, user_id, email, role) VALUES ($1, $2, $3, 'workspace_admin')", [`ws-${short}`, id, mail]); }
    await admin.query("INSERT INTO kept.person (id, name, label, email, platform, owner) VALUES ($1, $2, $3, $4, $5, $6)", [id, short, label, mail, platform, owner]); await admin.query("COMMIT");
  } catch (e) { await admin.query("ROLLBACK"); throw e; }
  return join1({ id, name: short, label, email: mail, platform, owner });
}
for (const p of (await admin.query("SELECT id, name, label, email, platform, owner FROM kept.person ORDER BY n")).rows) await join1(p);
if (!people.size) for (const p of [{ name: "VoiceUp", email: "voiceup@voiceup.local", platform: true }, { name: "SaaS owner", email: "saas@voiceup.local", owner: true }, { name: "Marketplace owner", email: "owner@voiceup.local" }, { name: "Seller", email: "seller@voiceup.local" }, { name: "Buyer", email: "buyer@voiceup.local" }]) await add(p);
if (first || known.steps !== steps) { known.ready = true; known.steps = steps; writeFileSync(note, JSON.stringify(known)); }

/** Where a person starts: an invitation first, then the marketplace, else the place where a business is made. */
async function refresh() {
  const { rows: shops } = await admin.query("SELECT i.slug FROM engine.marketplace m JOIN engine.installation i USING (installation_id) WHERE i.status = 'active' ORDER BY m.created_at"), asked = new Set((await admin.query("SELECT lower(email) email FROM engine.commercial_invitation WHERE status = 'pending'")).rows.map((r) => r.email));
  for (const p of people.values()) p.start = p.platform ? "/engine/admin" : p.owner || asked.has(p.email) || !shops.length ? "/engine/apps/saas" : `/engine/${shops.at(-1).slug}`;
}
const { http, tick, origin } = serveEngine({ admin, service: await as("service_role"), anon: await as("anon"), rpc: await functionCaller(admin), ui: join(here, "site"), port, people: { list: () => [...people.values()], add, refresh },
  home: { first: true, apart: true, title: "VoiceUp Engine on this computer", about: "Your work is kept in the data folder. Payments, email, SMS, WhatsApp and writing help are practice versions here. Each person opens in a tab of their own:", links: ' · <a href="/engine">Engine home page</a>' } });
const timer = setInterval(() => void tick().catch((e) => say(`Timed work failed: ${e.message}`)), 30000);
await new Promise((ok) => http.listen(port, "127.0.0.1", ok)); say(`Ready: ${origin}/local`); say("Close this window or press Ctrl+C to stop. Your work stays.");
if (!process.argv.includes("--no-browser")) { const [cmd, ...rest] = process.platform === "win32" ? ["cmd", "/c", "start", "", `${origin}/local`] : process.platform === "darwin" ? ["open", `${origin}/local`] : ["xdg-open", `${origin}/local`]; spawn(cmd, rest, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); }
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; clearInterval(timer); http.close(); http.closeAllConnections?.(); for (const p of people.values()) await p.client.end().catch(() => {}); if (server) await server.stop().catch(() => {}); else { await admin.query("CHECKPOINT").catch(() => {}); try { process.kill(Number(readFileSync(pidFile, "utf8").split(/\r?\n/)[0]), "SIGINT"); } catch { /* it stopped by itself */ } } say("Stopped. Your work is kept."); process.exit(0); };
for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) try { process.on(s, stop); } catch { /* not on this system */ }
