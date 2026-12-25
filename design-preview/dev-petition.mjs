import { createServer } from "vite"; import { petitionApi } from "./petitionApi.mjs"; import { sample } from "./sample.mjs";
const port = Number(process.env.PORT ?? 5192), origin = `http://127.0.0.1:${port}`;
process.env.VITE_SUPABASE_URL = origin; process.env.VITE_SUPABASE_ANON_KEY = "design-sample-only";
const answer = petitionApi({ origin, ...sample(origin) });
const vite = await createServer({ envDir: false, cacheDir: "/home/claude/b/tmp/vite-pt", server: { host: "127.0.0.1", port, strictPort: true }, plugins: [{ name: "petition", configureServer(s) { s.middlewares.use(async (q, r, n) => { try { if (!await answer(q, r)) n(); } catch (e) { console.error(e); r.statusCode = 500; r.end("{}"); } }); } }] });
await vite.listen(); console.log("ready", origin);
