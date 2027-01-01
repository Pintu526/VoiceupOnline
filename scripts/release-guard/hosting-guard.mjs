// Runs inside every build, on this computer, at Vercel and at Cloudflare. A build that fails is never put in place of the running one, so a
// wrong project, branch or database stops here, before anything is deployed. This does not depend on any setting in a hosting dashboard.
export const DEVELOPMENT_DATABASE = "ravweavcfrpiykfgtmbf", PRODUCTION_DATABASE = "seseeabxmnsrhghthemd";
const DEVELOPMENT_VERCEL = "voiceup-development", PAGES = /(^|\.)voiceup-staging\.pages\.dev$/;

/** Returns what was recognised, or throws. Unknown is a stop. */
export function assertBuildTarget(env) {
  const stop = reason => { throw new Error(`BUILD STOPPED, NOTHING IS DEPLOYED: ${reason}`); };
  const vercel = Boolean(env.VERCEL), pages = Boolean(env.CF_PAGES), hosted = vercel || pages;
  const commit = env.VERCEL_GIT_COMMIT_SHA || env.CF_PAGES_COMMIT_SHA || env.VOICEUP_RELEASE_COMMIT || "", branch = env.VERCEL_GIT_COMMIT_REF || env.CF_PAGES_BRANCH || "";
  const settings = Object.entries(env).filter(([key]) => /^(VITE_|SUPABASE_|DATABASE_URL|POSTGRES_)/.test(key)).map(([, value]) => String(value));
  const production = settings.some(value => value.includes(PRODUCTION_DATABASE)), development = String(env.VITE_SUPABASE_URL ?? "").includes(DEVELOPMENT_DATABASE);
  const project = env.VERCEL_PROJECT_NAME ?? "";

  const isProduction = production || (vercel && project === "voiceup-online") || (hosted && (branch === "main" || branch === "master"));
  // Certification branches must never deploy to a hosting environment.
  if (hosted && branch.startsWith("ci/voiceup-candidate/")) {
    stop("CI certification branches cannot deploy to hosted environments.");
  }
  if (isProduction) {
    if (/^development\/|^claude\/|^copilot\/|^fix\//.test(branch)) stop(`the branch ${branch} is not a Production release, but this build is set up for Production (${project || "Production database"}).`);
    // Production is a release of its own: its owner names the exact commit in the project's settings for that one release.
    if (!/^[a-f0-9]{40}$/.test(commit) || env.VOICEUP_PRODUCTION_RELEASE !== commit) stop("this is a Production build and VOICEUP_PRODUCTION_RELEASE does not name this exact commit.");
    return "production";
  }
  if (hosted && !development) stop("this host's database is not VoiceUp Development.");
  if (vercel && project && project !== DEVELOPMENT_VERCEL) stop(`the Vercel project ${project} is not ${DEVELOPMENT_VERCEL}.`);
  if (pages && env.CF_PAGES_URL) {
    let host = ""; try { host = new URL(env.CF_PAGES_URL).hostname; } catch { /* unknown */ }
    if (!PAGES.test(host)) stop("this Cloudflare Pages project is not voiceup-staging.");
  }
  return hosted ? "development" : "local";
}
