import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { discoverUkParliamentOfficeholderProfiles } from "../../supabase/functions/_shared/ukParliamentOfficeholderProfiles.ts";

const requests = [];
const result = await discoverUkParliamentOfficeholderProfiles(
  { name: "Layla Moran", constituency: "Oxford West and Abingdon", constituencyId: 4235 },
  async (url, options) => {
    const raw = execFileSync(process.platform === "win32" ? "curl.exe" : "curl", [
      "--proto", "=https", "--connect-timeout", "4", "--max-time", "8", "-sS",
      "--user-agent", options.headers["User-Agent"], "-w", "\n%{http_code}\n%{content_type}", url.href
    ], { encoding: "utf8", maxBuffer: 450_000 });
    const meta = raw.match(/\n(\d{3})\n([^\n]*)$/);
    if (!meta) throw new Error("transport_metadata_missing");
    requests.push({ url: url.href, status: Number(meta[1]) });
    return new Response(raw.slice(0, meta.index), { status: Number(meta[1]), headers: { "content-type": meta[2] } });
  }
);
assert.equal(result.fields.assemblyProfile.status, "institutional");
assert.equal(result.fields.facebook.status, "verifiedIndividual");
assert.equal(result.fields.officialEmail.status, "verifiedIndividual");
assert.equal(result.fields.whatsapp.status, "notFound");
const evidence = { requests, result, boundary: "Live adapter only. No authentication, campaign workspace, or Authority Master write was performed." };
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(evidence, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ requests, fields: Object.fromEntries(Object.entries(result.fields).map(([key, finding]) => [key, finding.status])) }));
