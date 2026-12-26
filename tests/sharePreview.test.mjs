import test from "node:test"; import assert from "node:assert/strict"; import { createServer } from "node:http"; import { readFileSync } from "node:fs";
import { isShareReader, sharedSlug, sharePreview, withSharePreview } from "../hosting/sharePreview.js";
const html = readFileSync("index.html", "utf8"), campaign = { slug: "a", status: "Published", title: "गाँव \"A\" <b>", description: "Text\n more", heroImage: "/p.webp" };
const meta = (page, name) => new RegExp(`(?:property|name)="${name}" content="([^"]*)"`).exec(page)?.[1];

test("each campaign link carries its own title, text, picture and address, and foreign text cannot leave its place", () => {
  const page = withSharePreview(html, campaign, "https://example.org/c/a?ref=VU-SECRET1#x");
  assert.equal(meta(page, "og:title"), "गाँव &#34;A&#34; &#60;b&#62;"); assert.equal(meta(page, "og:description"), "Text more"); assert.equal(meta(page, "og:image"), "https://example.org/p.webp");
  assert.equal(meta(page, "og:url"), "https://example.org/c/a"); assert.doesNotMatch(page, /VU-SECRET1|<b>|VoiceUp Business OS/);
  assert.equal(page.match(/<title>/g).length, 1); assert.match(page, /<div id="root"><\/div>/); assert.match(page, /\/src\/main\.tsx/);
  const other = withSharePreview(html, { ...campaign, title: "$& B", heroImage: "data:image/png;base64,AA" }, "https://example.org/c/b"); assert.equal(meta(other, "og:title"), "$&#38; B"); assert.equal(meta(other, "og:image"), undefined);
});

test("only readers of links get it; people, other pages, drafts and failures get the ordinary page", async (t) => {
  assert.ok(isShareReader("WhatsApp/2.23.20") && isShareReader("facebookexternalhit/1.1") && !isShareReader("Mozilla/5.0 (Linux; Android 14) Chrome/130") && !isShareReader(null));
  assert.deepEqual([sharedSlug("/c/a/"), sharedSlug("/c/a/b"), sharedSlug("/campaigns"), sharedSlug("/c/%E0%A4%A")], ["a", "", "", ""]);
  const server = createServer(async (q, r) => { let raw = ""; for await (const x of q) raw += x; const { slug } = JSON.parse(raw); if (slug === "broken") return q.socket.destroy(); r.end(JSON.stringify({ campaign: { campaign: { ...campaign, slug, status: slug === "draft" ? "Draft" : "Published" } } })); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); t.after(() => server.close());
  const ask = (path, agent, key = "k") => sharePreview(new Request(`https://example.org${path}`, { headers: { "user-agent": agent } }), { backend: `http://127.0.0.1:${server.address().port}`, key, page: async () => html });
  const answer = await ask("/c/a", "WhatsApp/2"); assert.equal(answer.status, 200); assert.match(await answer.text(), /og:title/);
  for (const [path, agent, key] of [["/c/a", "Mozilla/5.0"], ["/c/draft", "WhatsApp/2"], ["/c/broken", "WhatsApp/2"], ["/", "WhatsApp/2"], ["/c/a", "WhatsApp/2", ""]]) assert.equal(await ask(path, agent, key), undefined, path);
});
