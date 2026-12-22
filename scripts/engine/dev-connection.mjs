// Development database connection for scripts/engine/deploy-engine-dev.ps1.
//
// Root cause this replaces (18 Dec 2026): the raw Session pooler URI was handed to psql. libpq splits a URI at the FIRST
// "@", so a password containing "@" (or "/", "#", "?") moved the split: "pass@@aws-0-...pooler.supabase.com" became the
// host "@aws-0-...", which libpq treats as a local abstract socket ("connection to server on socket ... refused").
//
// Fix: parse the connection string here, splitting user information from the host at the LAST "@" (host names never
// contain "@"), and hand psql discrete PGHOST/PGPORT/PGUSER/PGDATABASE/PGPASSWORD values, so the password is never
// URI-parsed. The password is taken literally unless it is a well-formed percent-encoded string. The project identity is
// verified from the pooler user name or the direct host before anything connects.
export const DEV_PROJECT_REF = "ravweavcfrpiykfgtmbf";
export const PRODUCTION_PROJECT_REF = "seseeabxmnsrhghthemd";

export class ConnectionError extends Error {}

const PLACEHOLDER = /^\[?your[-_ ]?password\]?$/i;
const ENCODED = /^(?:[A-Za-z0-9\-._~!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/;

/** Parses a postgres:// or postgresql:// connection string whose password may contain any character. */
export function parseConnectionString(input) {
  if (typeof input !== "string" || !input.trim()) throw new ConnectionError("No connection string was provided.");
  const text = input.trim().replace(/^["']|["']$/g, "");
  const scheme = /^postgres(?:ql)?:\/\//i.exec(text);
  if (!scheme) throw new ConnectionError("Expected a postgresql:// connection string (Supabase > Connect > Session pooler).");
  const rest = text.slice(scheme[0].length);
  const at = rest.lastIndexOf("@");
  if (at <= 0) throw new ConnectionError("The connection string has no user name before the host.");
  const userInfo = rest.slice(0, at);
  const hostPart = rest.slice(at + 1);
  const hostMatch = /^([A-Za-z0-9.-]+)(?::(\d{1,5}))?(?:\/([^?#]*))?(?:[?#].*)?$/.exec(hostPart);
  if (!hostMatch) throw new ConnectionError("The host part of the connection string is not a valid TCP host name.");
  const colon = userInfo.indexOf(":");
  const rawUser = colon < 0 ? userInfo : userInfo.slice(0, colon);
  const rawPassword = colon < 0 ? null : userInfo.slice(colon + 1);
  const decode = (value) => {
    try { return decodeURIComponent(value); } catch { return value; }
  };
  const user = /%[0-9A-Fa-f]{2}/.test(rawUser) ? decode(rawUser) : rawUser;
  let password = rawPassword;
  if (password !== null && /%[0-9A-Fa-f]{2}/.test(password) && ENCODED.test(password)) password = decode(password);
  if (password !== null && (password === "" || PLACEHOLDER.test(password))) password = null;
  return {
    host: hostMatch[1].toLowerCase(),
    port: hostMatch[2] ? Number(hostMatch[2]) : 5432,
    user,
    database: hostMatch[3] ? decode(hostMatch[3]) : "postgres",
    password
  };
}

/** Refuses anything that is not the Development project, before any connection is attempted. */
export function assertDevelopmentTarget(conn) {
  const text = `${conn.user} ${conn.host}`;
  if (text.includes(PRODUCTION_PROJECT_REF)) throw new ConnectionError("This is the Production project. Refusing: Development only.");
  const pooler = /\.pooler\.supabase\.com$/.test(conn.host);
  const direct = conn.host === `db.${DEV_PROJECT_REF}.supabase.co`;
  if (pooler && conn.user !== `postgres.${DEV_PROJECT_REF}`) {
    throw new ConnectionError(`Pooler user must be postgres.${DEV_PROJECT_REF}. Refusing: Development only.`);
  }
  if (!pooler && !direct) throw new ConnectionError(`Host is neither the Supabase pooler nor db.${DEV_PROJECT_REF}.supabase.co.`);
  if (direct && conn.user !== "postgres") throw new ConnectionError("Direct connections must use the postgres user.");
  if (!Number.isInteger(conn.port) || conn.port < 1 || conn.port > 65535) throw new ConnectionError("Invalid port.");
  return { ...conn, projectRef: DEV_PROJECT_REF, mode: pooler ? (conn.port === 6543 ? "transaction-pooler" : "session-pooler") : "direct" };
}

/** JSON with every non-ASCII character escaped, so Windows PowerShell console code pages cannot alter the password. */
export function asciiJson(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

// CLI: reads DEV_DB_URL from the environment (never from arguments) and prints the discrete fields as ASCII JSON on
// stdout for PowerShell to load into PG* environment variables. Errors never include the connection string.
if (process.argv[1]?.endsWith("dev-connection.mjs")) {
  try {
    const conn = assertDevelopmentTarget(parseConnectionString(process.env.DEV_DB_URL ?? ""));
    process.stdout.write(asciiJson(conn));
  } catch (error) {
    process.stderr.write(`${error instanceof ConnectionError ? error.message : "Could not read the connection string."}\n`);
    process.exit(2);
  }
}
