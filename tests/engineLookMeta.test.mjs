import assert from "node:assert/strict";
import test from "node:test";
import { goodsData } from "../src/engine/saas/look/meta.ts";
const l = { title: "Ghee", description: "Made by  hand", priceMinor: 65050, currency: "INR", kind: "product", stock: 0, seller: "Kamdhenu", rating: null, reviews: 0, address: "https://x.test/g?item=1" };
test("a search engine is told the price, the seller and whether it is there, and no rating that nobody gave", () => {
  const d = goodsData(l); assert.equal(d["@type"], "Product"); assert.equal(d.description, "Made by hand"); assert.equal(d.offers.price, "650.50"); assert.equal(d.offers.availability, "https://schema.org/OutOfStock"); assert.equal(d.offers.seller.name, "Kamdhenu"); assert.ok(!("aggregateRating" in d));
  assert.deepEqual(goodsData({ ...l, rating: 4.5, reviews: 2 }).aggregateRating, { "@type": "AggregateRating", ratingValue: 4.5, reviewCount: 2 }); const s = goodsData({ ...l, kind: "service", stock: null }); assert.equal(s["@type"], "Service"); assert.ok(!("availability" in s.offers));
});
test("signing in remembers only a plain Engine page of this site", async () => { const { signInHref } = await import("../src/engine/platform/signIn.ts"); assert.equal(signInHref("/engine/loom/account"), "/login?return=%2Fengine%2Floom%2Faccount"); for (const x of ["//evil.example", "/engine/../admin", "/engine//evil.example", "https://evil.example", "/account"]) assert.equal(signInHref(x), "/login"); });
