// The owner's three scripts: readable by Windows PowerShell 5.1, limited to their purpose, and without values of settings.
import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync, readdirSync } from "node:fs";
const read = (name) => readFileSync(`scripts/owner/${name}`, "utf8"), all = readdirSync("scripts/owner").filter((f) => f.endsWith(".ps1"));
test("the owner's scripts are plain ASCII, which Windows PowerShell 5.1 reads correctly without a mark", () => {
  assert.deepEqual(all.sort(), ["Start-VoiceUp.ps1", "Stop-VoiceUp.ps1", "Test-VoiceUpHealth.ps1"]);
  for (const f of all) assert.doesNotMatch(read(f), /[^\x00-\x7f]/, f);
});
test("no script changes Git, a database, a deployment or another program", () => {
  for (const f of all) assert.doesNotMatch(read(f), /git [^\n]*\b(reset|clean|checkout|restore|stash|commit|push|add|merge)\b|supabase (db|functions|migration|secrets|link)|vercel |wrangler|taskkill|Stop-Process -Name|Remove-Item[^\n]*-Recurse/i, f);
  assert.match(read("Stop-VoiceUp.ps1"), /startedTicks/); assert.match(read("Start-VoiceUp.ps1"), /if \(\$StopOldPreviews -and \$one\.OldPreview\) \{ Stop-Process -Id \$one\.Id/); assert.equal(read("Start-VoiceUp.ps1").match(/Stop-Process/g).length, 1);
  assert.doesNotMatch(read("Test-VoiceUpHealth.ps1"), /Set-Content|Out-File|New-Item|Remove-Item|Stop-Process|Start-Process/);
});
test("the start refuses Production, and only this computer can reach the application", () => {
  assert.match(read("Start-VoiceUp.ps1"), /names the Production project/);
  assert.match(read("serve.mjs"), /listen\(at, "127\.0\.0\.1"\)/); assert.doesNotMatch(read("serve.mjs"), /0\.0\.0\.0/);
});
