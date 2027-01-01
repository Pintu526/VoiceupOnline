// One lock for everything that changes shared Development: a push to development/voiceup-master, a hosted deployment or a
// Development migration. CampaignOS and Engine use the same file, outside every worktree.
//   node release-lock.mjs status
//   node release-lock.mjs run --owner engine -- <command> [arguments]     holds the lock while the command runs
//   node release-lock.mjs recover --owner <name>                          archives a lock whose process is gone
//   node release-lock.mjs check                                           succeeds only inside the process tree of the holder
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const STALE_AFTER_MS = 10 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
export const lockDirectory = (env = process.env) => env.VOICEUP_RELEASE_LOCK_DIR
  || (process.platform === "win32" ? "D:/VoiceUp-Checkpoints/CI-CD/Release-Control/lock" : "");

export function createReleaseLock({ directory = lockDirectory(), now = () => Date.now(), machine = hostname(), alive = processAlive } = {}) {
  if (!directory) throw new Error("Set VOICEUP_RELEASE_LOCK_DIR.");
  const file = join(directory, "development.lock.json");
  const read = () => {
    try { return JSON.parse(readFileSync(file, "utf8")); } catch (error) {
      if (error.code === "ENOENT") return null;
      return { owner: "unreadable lock file", token: "", heartbeatAt: now(), machine: "", pid: 0 };
    }
  };
  const replace = value => {
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(value, null, 2));
    renameSync(temporary, file);
  };
  const describe = lock => `${lock.owner} (process ${lock.pid} on ${lock.machine || "unknown"}, since ${new Date(lock.startedAt || lock.heartbeatAt).toISOString()})`;
  /** Takes one abandoned lock away. Of several processes that try, exactly one may: the first to claim that lock's own token. */
  const archive = lock => {
    const kept = join(directory, `recovered-${lock.token || "unreadable"}.json`);
    writeFileSync(`${kept}.claim`, `${process.pid}\n`, { flag: "wx" });
    if (read()?.token !== lock.token) throw Object.assign(new Error("The lock changed hands."), { code: "EEXIST" });
    renameSync(file, kept);
    return kept;
  };
  return {
    file, read,
    acquire(owner, note = "") {
      if (!/^[\w .-]{2,60}$/.test(owner ?? "")) throw new Error("Say who holds the lock: --owner <name>.");
      mkdirSync(directory, { recursive: true });
      const lock = { owner, note, token: randomUUID(), pid: process.pid, machine, startedAt: now(), heartbeatAt: now() };
      // The content is complete before the lock name appears, so no reader meets a half-written lock.
      const temporary = `${file}.${lock.token}.tmp`;
      writeFileSync(temporary, JSON.stringify(lock, null, 2), { flag: "wx" });
      try {
        try { linkSync(temporary, file); } catch (error) {
          if (error.code !== "EEXIST") throw error;
          const holder = read();
          // The same owner goes on at once after an interruption (Ctrl+C, a closed window). Another owner's lock is never taken here.
          if (!holder || holder.owner !== owner || holder.machine !== machine || alive(holder.pid)) throw error;
          archive(holder);
          linkSync(temporary, file);
        }
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const holder = read();
        throw new Error(`Development release is locked by ${holder ? describe(holder) : "another process"}. Nothing was changed.`);
      } finally { rmSync(temporary, { force: true }); }
      return lock;
    },
    holds: token => Boolean(token) && read()?.token === token,
    heartbeat(token) {
      const lock = read();
      if (!token || lock?.token !== token) throw new Error("The release lock was lost. Stopping before any further change.");
      replace({ ...lock, heartbeatAt: now() });
    },
    release(token) {
      if (!token || read()?.token !== token) return false;
      rmSync(file, { force: true });
      return true;
    },
    /** Only a lock whose process ended on this machine and that stopped reporting is taken away, and it is kept as evidence. */
    recover(by) {
      const lock = read();
      if (!lock) return { recovered: false, reason: "There is no lock." };
      if (lock.machine !== machine) return { recovered: false, reason: `The lock belongs to ${lock.machine || "an unknown machine"}. Recover it there.` };
      if (alive(lock.pid)) return { recovered: false, reason: `${describe(lock)} is still running.` };
      if (now() - lock.heartbeatAt < STALE_AFTER_MS) return { recovered: false, reason: "The lock reported less than 10 minutes ago. Wait, then try again." };
      const kept = archive(lock);
      writeFileSync(`${kept}.by.txt`, `${by}\n${new Date(now()).toISOString()}\n`);
      return { recovered: true, previous: describe(lock), archive: kept };
    }
  };
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}

/** Runs work while the lock reports itself. The lock is given back on success and on failure. */
export async function withReleaseLock(lock, owner, note, work) {
  const held = lock.acquire(owner, note);
  let lost = null;
  const timer = setInterval(() => { try { lock.heartbeat(held.token); } catch (error) { lost = error; } }, HEARTBEAT_MS);
  try {
    return await work(held.token, () => { if (lost) throw lost; lock.heartbeat(held.token); });
  } finally { clearInterval(timer); lock.release(held.token); }
}

async function main([command, ...rest]) {
  const lock = createReleaseLock();
  const split = rest.indexOf("--");
  const options = split < 0 ? rest : rest.slice(0, split);
  const owner = options[options.indexOf("--owner") + 1];
  if (command === "status") {
    const holder = lock.read();
    console.log(holder ? JSON.stringify({ ...holder, token: undefined }, null, 2) : "Free");
  } else if (command === "check") {
    if (!lock.holds(process.env.VOICEUP_RELEASE_LOCK_TOKEN)) throw new Error("This step changes shared Development and needs the release lock: node release-lock.mjs run --owner <name> -- <command>");
  } else if (command === "recover" && options.includes("--owner")) {
    const result = lock.recover(owner);
    console.log(JSON.stringify(result, null, 2));
    if (!result.recovered) process.exitCode = 1;
  } else if (command === "run" && options.includes("--owner") && split >= 0 && rest[split + 1]) {
    const [executable, ...args] = rest.slice(split + 1);
    process.exitCode = await withReleaseLock(lock, owner, executable, token => new Promise((done, fail) => {
      const child = spawn(executable, args, { stdio: "inherit", env: { ...process.env, VOICEUP_RELEASE_LOCK_TOKEN: token } });
      // Ctrl+C reaches the child too. This process stays until the child has ended, then gives the lock back.
      const wait = () => {};
      process.on("SIGINT", wait);
      child.on("error", fail);
      child.on("exit", code => { process.off("SIGINT", wait); done(code ?? 1); });
    }));
  } else throw new Error("Use: status | check | recover --owner <name> | run --owner <name> -- <command>");
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
