// A button that opens "There is nothing at this address" is a dead end. Every fixed Engine address in the product has to exist.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { engineRoute } from "../src/engine/owner/routes.ts";

const files = readdirSync("src", { recursive: true }).map((f) => `src/${String(f).replaceAll("\\", "/")}`).filter((f) => /\.tsx?$/.test(f) && !f.endsWith("engine/runtime/route.ts"));

test("every fixed link to the Engine opens a page", () => {
  const seen = new Set();
  for (const file of files) for (const [, link] of readFileSync(file, "utf8").matchAll(/(?:href=|href: |assign\(|replace\(|navigate\()\{?["'`](\/engine(?:\/[^"'`$?#]*)?)["'`?#]/g)) {
    seen.add(link);
    if (link.startsWith("/engine/manufacture")) continue; // the manufacturing pages have their own switch in owner/main.tsx
    assert.notEqual(engineRoute(link).view, "missing", `${file} links to ${link}`);
  }
  for (const known of ["/engine/apps/business", "/engine/create", "/engine/apps", "/engine/admin"]) assert.ok(seen.has(known), known);
});
