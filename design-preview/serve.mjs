// Shows the design on this computer, in one window: the website and CampaignOS workspace (4360), the petition with a practice signing
// service (4361), Engine with a practice business (4362) and the account of an invented supporter (4363). It answers only this computer, sends no message and takes no money.
//   node serve.mjs [--no-browser] [--empty]
import { createServer } from "node:http"; import { existsSync, readFileSync, statSync } from "node:fs"; import { spawn } from "node:child_process";
import { dirname, extname, join, normalize, sep } from "node:path"; import { fileURLToPath } from "node:url";
import { petitionApi } from "./petitionApi.mjs"; import { accountApi, signIn } from "./accountApi.mjs"; import { sample } from "./sample.mjs";
const here = dirname(fileURLToPath(import.meta.url)), at = (p) => `http://127.0.0.1:${p}`, SITE = 4360, PETITION = 4361, ENGINE = 4362, ACCOUNT = 4363;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".woff2": "font/woff2", ".ttf": "font/ttf", ".mp3": "audio/mpeg", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json", ".gz": "application/octet-stream", ".pdf": "application/pdf", ".ico": "image/x-icon", ".gif": "image/gif", ".mp4": "video/mp4" };
const send = (res, file) => { res.writeHead(200, { "content-type": types[extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-cache" }); res.end(readFileSync(file)); };
const files = (folder) => (req, res) => { const path = decodeURIComponent(new URL(req.url, at(SITE)).pathname), file = normalize(join(folder, path)); if (!file.startsWith(folder + sep) && file !== folder) { res.writeHead(400); res.end(); return true; } if (path !== "/" && existsSync(file) && statSync(file).isFile()) { send(res, file); return true; } return false; };
const go = (res, to) => { res.writeHead(302, { location: to }); res.end(); };
const web = join(here, "site"), petitionWeb = join(here, "petition"), fromWeb = files(web), fromPetition = files(petitionWeb), fromHere = files(join(here, "start")), fromParts = files(join(here, "parts"));
const site = createServer((req, res) => { try { const url = new URL(req.url, at(SITE)), p = url.pathname;
  if (p === "/screens") return go(res, "/screens/"); if (p === "/screens/") return send(res, join(here, "start/index.html")); if (p.startsWith("/screens/")) { req.url = p.slice(8); return fromHere(req, res) || (res.writeHead(404), res.end()); }
  if (/^\/engine(\/|$)/.test(p)) return go(res, at(ENGINE) + p + url.search); if (/^\/c\//.test(p)) return go(res, at(PETITION) + p + url.search);
  if (!fromWeb(req, res)) send(res, join(web, "index.html")); } catch (e) { console.error(e.message); res.writeHead(500); res.end(); } });
const practice = petitionApi({ origin: at(PETITION), ...sample(at(PETITION)) });
const petition = createServer(async (req, res) => { try { const url = new URL(req.url, at(PETITION));
  if (await member(req, res) || await practice(req, res)) return; if (/^\/engine(\/|$)/.test(url.pathname)) return go(res, at(ENGINE) + url.pathname + url.search);
  if (fromPetition(req, res) || (/\.[a-z0-9]+$/i.test(url.pathname) && fromWeb(req, res))) return; if (!/^\/c\//.test(url.pathname)) return go(res, at(SITE) + url.pathname + url.search); send(res, join(petitionWeb, "index.html")); } catch (e) { console.error(e.message); if (!res.headersSent) res.writeHead(500); res.end("{}"); } });
const member = accountApi({ origin: at(PETITION) });
// The same website on an address of its own, where the invented Anita Sample is signed in. Visitors on the petition stay visitors.
const accounts = createServer((req, res) => { try { const url = new URL(req.url, at(ACCOUNT)), p = url.pathname;
  if (p === "/practice") { const to = url.searchParams.get("to") ?? "/account"; res.writeHead(200, { "content-type": types[".html"], "cache-control": "no-store" }); return res.end(signIn(/^\/[a-z]/i.test(to) ? to : "/account")); }
  if (/^\/c\//.test(p)) return go(res, at(PETITION) + p + url.search); if (/^\/(app|start|engine)(\/|$)/.test(p)) return go(res, at(SITE) + p + url.search);
  if (p.startsWith("/design-preview/")) { req.url = p.slice(15); if (p.endsWith(".png")) return fromParts(req, res) || (res.writeHead(404), res.end()); req.url = p; }
  if (fromPetition(req, res) || fromWeb(req, res)) return; send(res, join(petitionWeb, "index.html")); } catch (e) { console.error(e.message); if (!res.headersSent) res.writeHead(500); res.end(); } });
const listen = (server, port) => new Promise((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });
try { await listen(site, SITE); await listen(petition, PETITION); await listen(accounts, ACCOUNT); } catch (e) { console.error(e.code === "EADDRINUSE" ? `It is already running. Open ${at(SITE)}/screens` : e.message); process.exit(1); }
console.log(`\n  All screens:  ${at(SITE)}/screens\n`);
const empty = process.argv.includes("--empty"); // Engine as a customer meets it on the first day: no trade, no plan, no shop
const engine = spawn(process.execPath, ["server.mjs", "--data", join(here, empty ? "engine-data-empty" : "engine-data"), "--port", String(ENGINE), ...(empty ? [] : ["--sample", join(here, "engine-sample.sql")]), "--no-browser"], { cwd: join(here, "engine"), stdio: ["ignore", "inherit", "inherit"] });
engine.on("exit", (code) => { if (code) console.error("  Engine stopped. The website, CampaignOS and the petition still work."); });
if (!process.argv.includes("--no-browser")) { const [cmd, ...rest] = process.platform === "win32" ? ["cmd", "/c", "start", "", `${at(SITE)}/screens`] : process.platform === "darwin" ? ["open", `${at(SITE)}/screens`] : ["xdg-open", `${at(SITE)}/screens`]; spawn(cmd, rest, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); }
const stop = () => { site.close(); petition.close(); accounts.close(); if (engine.exitCode === null) { engine.once("exit", () => process.exit(0)); engine.kill("SIGINT"); setTimeout(() => process.exit(0), 8000).unref(); } else process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
