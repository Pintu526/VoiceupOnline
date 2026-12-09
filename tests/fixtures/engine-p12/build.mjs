import { resolve } from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";

if (!process.argv[2]) throw new Error("Provide an output directory outside the checkout.");
await build({
  configFile: false,
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: resolve(process.argv[2]),
    emptyOutDir: false,
    rollupOptions: {
      input: resolve("tests/fixtures/engine-p12/index.html"),
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(?:react|react-dom|scheduler)\//.test(id)) return "shared-react";
        }
      }
    }
  }
});
