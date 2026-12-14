import { defineConfig, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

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

export default defineConfig({
  plugins: [engineRoutes, react(), tailwindcss()],
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      input: ["index.html", "supporter-email-confirmed.html", "supporter-reset-password.html"]
    }
  }
});
