// Serves the built VoiceUp application on this computer, with the same rules as vercel.json. Start-VoiceUp.ps1 starts it.
//   node scripts/owner/serve.mjs <folder with the built site> [port] [second port]
// Only this computer can reach it. The pages talk to the hosted Development services named in .env.local.
import { createServer } from "node:http"; import { existsSync, readFileSync, statSync } from "node:fs"; import { extname, join, normalize, resolve, sep } from "node:path";
const [folder, port = "5200", second = ""] = process.argv.slice(2), site = resolve(folder ?? "");
if (!folder || !existsSync(join(site, "index.html"))) { console.error("No built site in this folder. Run Start-VoiceUp.ps1."); process.exit(1); }
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".woff2": "font/woff2", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".gz": "application/gzip", ".txt": "text/plain; charset=utf-8", ".pdf": "application/pdf", ".ico": "image/x-icon" };
// vercel.json without the two rules that only make sense on https.
const hosted = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")).headers.find((h) => h.source === "/(.*)").headers;
const rules = Object.fromEntries(hosted.filter((h) => h.key !== "Strict-Transport-Security").map((h) => [h.key.toLowerCase(), h.value.replace(/;\s*upgrade-insecure-requests/, "")]));
function answer(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }); return res.end(); }
  let path; try { path = decodeURIComponent(new URL(req.url, "http://localhost").pathname); } catch { res.writeHead(400); return res.end(); }
  let file = normalize(join(site, path));
  if (path.includes("\0") || (file !== site && !file.startsWith(site + sep))) { res.writeHead(400); return res.end(); }
  if (!existsSync(file) || !statSync(file).isFile()) file = join(site, /^\/engine(\/|$)/.test(path) ? "engine-shell.html" : "index.html");
  const body = readFileSync(file), size = body.length, part = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
  const head = { ...rules, "cache-control": "no-cache", "content-type": types[extname(file).toLowerCase()] ?? "application/octet-stream", "accept-ranges": "bytes" };
  if (part && Number(part[1]) < size) {
    const from = Number(part[1]), to = Math.min(part[2] ? Number(part[2]) : size - 1, size - 1);
    res.writeHead(206, { ...head, "content-range": `bytes ${from}-${to}/${size}`, "content-length": to - from + 1 }); return res.end(req.method === "HEAD" ? undefined : body.subarray(from, to + 1));
  }
  res.writeHead(200, { ...head, "content-length": size }); res.end(req.method === "HEAD" ? undefined : body);
}
const listen = (at, host) => new Promise((ok, no) => { const server = createServer(answer); server.once("error", no); server.listen(Number(at), host, ok); });
// "localhost" means 127.0.0.1 for some programs and ::1 for others. A computer without ::1 is fine.
async function open(at) { await listen(at, "127.0.0.1"); await listen(at, "::1").catch((e) => { if (e.code === "EADDRINUSE") throw e; }); }
try { await open(port); } catch (e) { console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use by another program.` : e.message); process.exit(1); }
console.log(`VoiceUp: http://localhost:${port}`);
if (second) await open(second).then(() => console.log(`The same application: http://localhost:${second}`), () => console.log(`Port ${second} is in use by another program; it is not needed.`));
