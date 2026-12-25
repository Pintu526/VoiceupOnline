// Browser acceptance of pictures, papers and other languages (start scripts/engine/local-acceptance.mjs --empty first).
import { openBrowser, readyMarketplace } from "../support/engineBrowser.mjs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const sample = (n) => fileURLToPath(new URL(`../../public/engine-samples/goudhan/${n}.jpg`, import.meta.url)), pdf = { name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };
const b = await openBrowser(), { be, shot, stage, layout } = b, { asha, seller, base } = await stage("A marketplace is ready", () => readyMarketplace(b));
const ravi = await seller("ravi", "Ravi Dairy"), work = async (p, area) => { await p.goto(`${base}/${area}`); await p.getByRole("tab").first().waitFor(); };
await stage("A seller lists goods with two pictures in one go", async () => {
  await work(ravi, "seller"); await ravi.getByLabel("Title").fill("Bilona ghee, 500 ml"); await ravi.getByLabel("Category").selectOption("furniture"); await ravi.getByLabel("Price (INR)").fill("950"); await ravi.getByLabel("Stock", { exact: true }).fill("12");
  await ravi.getByLabel("Add pictures").setInputFiles([sample("bilona-ghee"), sample("clay-diya")]); await ravi.getByText("2 pictures chosen").waitFor(); await ravi.do("button", "Send for approval"); await ravi.locator("li", { hasText: "Bilona ghee" }).first().waitFor();
});
await stage("The marketplace approves; a buyer sees the pictures", async () => {
  await work(asha, "admin"); await asha.do("button", "Approve: Bilona ghee"); await asha.getByText("Saved.").first().waitFor(); const v = await be("buyer", "/engine/decor-odisha"); await v.locator(".em-card img").first().waitFor(); await layout(v, "shop"); await shot(v, "media-shop"); await v.do("link", "View: Bilona ghee"); await v.locator(".em-main img").waitFor(); assert.equal(await v.locator(".em-thumbs button").count(), 2); await v.do("button", "Picture 2"); await shot(v, "media-product"); await layout(v, "product");
});
await stage("A certificate and Odia words wait for the marketplace, then show", async () => {
  await work(ravi, "seller"); await ravi.locator("summary", { hasText: "Pictures, papers and languages" }).first().click(); await ravi.getByLabel("Name of the paper").fill("Laboratory report"); await ravi.getByLabel("Who gave it").fill("State laboratory"); await ravi.getByLabel("Valid until").fill("2030-01-01"); await ravi.getByLabel("File (PDF or picture)").setInputFiles(pdf); await ravi.do("button", "Add this paper"); await ravi.getByText("Saved.").waitFor();
  await ravi.getByLabel("Name in Odia").fill("ବିଲୋନା ଘିଅ"); await ravi.do("button", "Save languages"); await ravi.getByText("Waiting for the marketplace").nth(1).waitFor(); await layout(ravi, "seller files"); await shot(ravi, "media-seller");
  await work(asha, "admin"); await asha.getByRole("heading", { name: "Pictures and papers to look at" }).waitFor(); await shot(asha, "media-owner"); await layout(asha, "owner"); await asha.do("button", "Show to buyers: Laboratory report"); await asha.getByText("Saved.").waitFor(); await asha.do("button", "Show to buyers: Bilona ghee"); await asha.getByText("Nothing to look at.").waitFor();
  const v = await be("nila", "/engine/decor-odisha"); await v.getByText("Certificate checked").first().waitFor(); await v.getByLabel("Only with a checked certificate").check(); await v.locator("h3", { hasText: "Bilona" }).waitFor(); await v.getByRole("link", { name: "ଓଡ଼ିଆ" }).or(v.getByRole("button", { name: "ଓଡ଼ିଆ" })).first().click(); await v.locator("h3", { hasText: "ବିଲୋନା ଘିଅ" }).waitFor(); await layout(v, "Odia"); await shot(v, "media-odia");
});
await b.finish();
