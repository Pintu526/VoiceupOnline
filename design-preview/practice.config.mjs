// The practice build of the website: the ordinary build, with invented records where a screen reads its book from the server.
// Reading is replaced; every change a person tries still goes to the real function, which says that this copy has no server.
import { mergeConfig } from "vite";
import base from "../vite.config.ts";

const records = new URL("./practiceRecords.mjs", import.meta.url).pathname;
const read = {
  "src/businessOs/fundLedgerClient.ts": { fetchFundServerState: "fund" },
  "src/businessOs/proveEvidenceClient.ts": { fetchProveServerState: "proof" },
  "src/backend.ts": { loadCampaignPlanWork: "plan", loadCoordinatorNetwork: "network" },
};
const practice = {
  name: "voiceup-practice-records", enforce: "pre",
  transform(code, id) {
    const file = Object.keys(read).find((name) => id.split("?")[0].endsWith(name));
    if (!file) return null;
    let out = code;
    for (const [name, record] of Object.entries(read[file])) {
      const start = `export async function ${name}(`;
      if (!out.includes(start)) throw new Error(`${file}: ${name} is not where the practice build expects it`);
      out = `${out.replace(start, `async function real_${name}(`)}\nexport async function ${name}() { void real_${name}; return structuredClone(practice_${record}); }`;
    }
    return { code: `import { ${Object.values(read[file]).map((r) => `${r} as practice_${r}`).join(", ")} } from ${JSON.stringify(records)};\n${out}`, map: null };
  },
};
export default mergeConfig(base, { plugins: [practice] });
