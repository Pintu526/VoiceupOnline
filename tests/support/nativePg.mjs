// Opt-in native PostgreSQL (embedded-postgres binaries, throwaway data directory). Set NATIVE_PG_DIR to a directory where
// `npm i embedded-postgres pg` was run (kept OUTSIDE the repository). Never touches Supabase or any network database.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const nativeDir = process.env.NATIVE_PG_DIR;
export const nativeAvailable = Boolean(nativeDir && existsSync(join(nativeDir, "node_modules", "embedded-postgres")) && existsSync(join(nativeDir, "node_modules", "pg")));
export const nativeSkip = nativeAvailable ? false : "Native PostgreSQL not available (set NATIVE_PG_DIR). Real concurrency NOT verified natively.";

export async function startNative() {
  const EmbeddedPostgres = (await import(pathToFileURL(join(nativeDir, "node_modules", "embedded-postgres", "dist", "index.js")).href)).default;
  const pgMod = await import(pathToFileURL(join(nativeDir, "node_modules", "pg", "lib", "index.js")).href);
  const { Client } = pgMod.default ?? pgMod;
  const dataDir = mkdtempSync(join(tmpdir(), "fc-native-"));
  const port = 54000 + Math.floor(Math.random() * 900);
  const server = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "pw", port, persistent: false });
  await server.initialise();
  await server.start();
  const clients = [];
  const connect = async () => { const c = new Client({ host: "127.0.0.1", port, user: "postgres", password: "pw", database: "postgres" }); await c.connect(); clients.push(c); return c; };
  const stop = async () => {
    for (const c of clients) await c.end().catch(() => {});
    await server.stop().catch(() => {});
    rmSync(dataDir, { recursive: true, force: true });
  };
  return { connect, stop };
}
