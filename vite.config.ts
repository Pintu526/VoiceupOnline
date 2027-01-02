import { execSync } from "node:child_process";
import { defineConfig, loadEnv, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

import { assertBuildTarget } from "./scripts/release-guard/hosting-guard.mjs";
import { isEnginePath } from "./src/engine/owner/routes";

const engineShell: Connect.NextHandleFunction = (request, _response, next) => {
  const path = request.url?.split("?", 1)[0];
  if (path && isEnginePath(path)) request.url = "/engine-shell.html";
  next();
};

const engineRoutes: Plugin = {
  name: "voiceup-engine-shell",
  config() { return { build: { rollupOptions: { input: ["engine-shell.html"] } } }; },
  configureServer(server) { server.middlewares.use(engineShell); },
  configurePreviewServer(server) { server.middlewares.use(engineShell); }
};

// A build for the wrong project, branch or database stops before it can replace anything.
const hostingGuard: Plugin = {
  name: "voiceup-hosting-guard",
  apply: "build",
  config(_, { mode }) { assertBuildTarget({ ...loadEnv(mode, ".", ""), ...(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env }); }
};

// Identify the deployed build even when the Pages control plane is unavailable.
const releaseIdentity: Plugin = {
  name: "voiceup-release-identity",
  apply: "build",
  generateBundle(_, bundle) {
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
    let commit = env?.CF_PAGES_COMMIT_SHA || env?.VERCEL_GIT_COMMIT_SHA || env?.VOICEUP_RELEASE_COMMIT;
    if (!commit) {
      try { commit = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim(); } catch { /* ignore */ }
    }
    if (!commit || !/^[a-f0-9]{40}$/.test(commit)) return;
    const entries = Object.values(bundle)
      .filter(item => item.type === "chunk" && item.isEntry)
      .map(item => item.fileName).sort();
    this.emitFile({ type: "asset", fileName: "release.json", source: JSON.stringify({ commit, entries }) });
  }
};

export default defineConfig({
  // Only VoiceUp's own settings reach the browser. A host's own entries (VITE_VERCEL_*) stay out, so that every host builds the same files from the same commit.
  envPrefix: ["VITE_SUPABASE_", "VITE_VOICEUP_", "VITE_GAUPOINTS_", "VITE_SENTRY_", "VITE_PUBLIC_", "VITE_SITE_", "VITE_BANNER_AI_"],
  plugins: [hostingGuard, engineRoutes, react(), tailwindcss(), releaseIdentity],
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      input: ["index.html", "supporter-email-confirmed.html", "supporter-reset-password.html"]
    }
  }
});
