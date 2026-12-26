// The practice build for the petition and the signed-in account: the ordinary build, and one extra page that shows single parts (stand.html).
import { mergeConfig } from "vite";
import base from "../vite.config.ts";
export default mergeConfig(base, { build: { rollupOptions: { input: ["design-preview/stand.html"] } } });
