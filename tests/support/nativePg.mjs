// Opt-in native PostgreSQL (embedded-postgres binaries, throwaway data directory). Set NATIVE_PG_DIR to a directory where
// `npm i embedded-postgres pg` was run (kept OUTSIDE the repository). Never touches Supabase or any network database.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const nativeDir = process.env.NATIVE_PG_DIR;
export const nativeAvailable = Boolean(nativeDir && existsSync(join(nativeDir, "node_modules", "embedded-postgres")) && existsSync(join(nativeDir, "node_modules", "pg")));
export const nativeSkip = nativeAvailable ? false : "Native PostgreSQL not available (set NATIVE_PG_DIR). Real concurrency NOT verified natively.";

// Every cluster is UTF-8, whatever the machine's locale (Windows would inherit for example English_India.1252, which cannot
// store Hindi or Odia). "C" exists on every platform and is compatible with UTF-8.
const UTF8_CLUSTER = ["--encoding=UTF8", "--locale=C"];
const LOOPBACK = "127.0.0.1";
const MAX_START_ATTEMPTS = 5;
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 35_000;
const execFileAsync = promisify(execFile);
// PostgreSQL's own messages when it cannot listen: port in use, or (Windows) reserved. Any other failure is not retried.
const PORT_UNAVAILABLE = /could not bind [^\n]*address|could not create (listen socket|any TCP\/IP sockets)/i;

/** A free loopback port chosen by the operating system, which never hands out ports it has reserved (Windows, Linux). */
export function allocatePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen({ port: 0, host: LOOPBACK, exclusive: true }, () => {
      const { port } = probe.address();
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

const hasExited = (child) => !child || child.exitCode !== null || child.signalCode !== null;

/** Stops only the process this instance started. embedded-postgres waits forever for a process that has already exited. */
async function stopOwn(server, dataDir) {
  const child = server.process;
  if (hasExited(child)) {
    server.process = undefined;
    return;
  }

  if (process.platform !== "win32" || !child.pid) {
    return server.stop();
  }

  const pid = Number(
    readFileSync(join(dataDir, "postmaster.pid"), "utf8").split("\n")[0]
  );

  if (pid !== child.pid)
    throw new Error("Refusing to stop a different PostgreSQL cluster");

  let pgCtl = child.spawnfile
    ? join(dirname(child.spawnfile), "pg_ctl.exe")
    : undefined;

  if (!pgCtl || !existsSync(pgCtl)) {
    const binaries = await import(pathToFileURL(join(
      nativeDir, "node_modules", "@embedded-postgres",
      "windows-x64", "dist", "index.js"
    )).href);
    pgCtl = binaries.pg_ctl;
  }

  await execFileAsync(
    pgCtl,
    ["stop", "-D", dataDir, "-m", "fast", "-w", "-t", "30"],
    { windowsHide: true, timeout: STOP_TIMEOUT_MS }
  );

  if (!hasExited(child)) {
    await new Promise((resolve, reject) => {
      const onExit = () => {
        clearTimeout(timer);
        child.removeListener("exit", onExit);
        resolve();
      };

      const timer = setTimeout(() => {
        child.removeListener("exit", onExit);
        reject(new Error("PostgreSQL shutdown did not finish"));
      }, STOP_TIMEOUT_MS);

      child.once("exit", onExit);
      if (hasExited(child)) onExit();
    });
  }

  server.process = undefined;
}

function startOnce(server, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`PostgreSQL was not ready within ${timeoutMs} ms`)), timeoutMs); });
  return Promise.race([server.start(), timeout]).finally(() => clearTimeout(timer));
}

/**
 * Starts a throwaway cluster on a free port. The port is released just before PostgreSQL takes it, so another process can
 * win the race: only that failure is retried, on a new port, at most `maxAttempts` times. PostgreSQL listens on
 * 127.0.0.1 alone, so it either owns the port the tests connect to or does not start. A failed start leaves no process
 * and no data directory behind.
 */
export async function startCluster(EmbeddedPostgres, { prefix = "fc-native-", allocate = allocatePort, maxAttempts = MAX_START_ATTEMPTS, startTimeoutMs = START_TIMEOUT_MS, initdbFlags = UTF8_CLUSTER } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), prefix));
  // Retries: on Windows the files of a process that has just ended can stay locked for a moment.
  const removeData = () => {
    if (existsSync(join(dataDir, "postmaster.pid"))) throw new Error("PostgreSQL shutdown unverified; retaining fixture");
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  let server;
  try {
    for (let attempt = 1; ; attempt += 1) {
      const port = await allocate();
      let log = "";
      // Only the fixture removes its directory, after shutdown and with lock retries.
      server = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "pw", port, persistent: true,
        initdbFlags, postgresFlags: ["-c", `listen_addresses=${LOOPBACK}`],
        onLog: (message) => { log = (log + message).slice(-4000); console.log(message); } });
      if (attempt === 1) await server.initialise();
      try {
        await startOnce(server, startTimeoutMs);
        return { host: LOOPBACK, port, stop: async () => { await stopOwn(server, dataDir); removeData(); } };
      } catch (error) {
        const collision = hasExited(server.process) && PORT_UNAVAILABLE.test(log);
        if (!collision || attempt >= maxAttempts) {
          throw new Error(`PostgreSQL did not start on port ${port} (attempt ${attempt} of ${maxAttempts}): ${error?.message ?? "process exited"}\n${log.trim()}`);
        }
        await stopOwn(server, dataDir);
      }
    }
  } catch (error) {
    if (server) {
      try {
        await stopOwn(server, dataDir);
      } catch (shutdownError) {
        throw new AggregateError(
          [error, shutdownError],
          "PostgreSQL startup and shutdown failed"
        );
      }
    }
    removeData();
    throw error;
  }
}

export async function startNative({ prefix, initdbFlags } = {}) {
  const EmbeddedPostgres = (await import(pathToFileURL(join(nativeDir, "node_modules", "embedded-postgres", "dist", "index.js")).href)).default;
  const pgMod = await import(pathToFileURL(join(nativeDir, "node_modules", "pg", "lib", "index.js")).href);
  const { Client } = pgMod.default ?? pgMod;
  const { host, port, stop: stopCluster } = await startCluster(EmbeddedPostgres, { prefix, initdbFlags });
  const clients = [];
  const connect = async () => { const c = new Client({ host, port, user: "postgres", password: "pw", database: "postgres" }); await c.connect(); clients.push(c); return c; };
  const stop = async () => {
    for (const c of clients) await c.end().catch(() => {});
    await stopCluster();
  };
  try {
    const probe = await connect();
    const { server_encoding: encoding } = (await probe.query("SHOW server_encoding")).rows[0];
    if (encoding !== "UTF8") throw new Error(`The test database encoding is ${encoding}; UTF8 is required for multilingual data.`);
  } catch (error) {
    await stop();
    throw error;
  }
  return { connect, stop };
}
