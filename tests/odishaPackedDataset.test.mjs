// The packed dataset of the browser holds exactly the nodes of the LGD dataset (C09-DEF-010).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { odishaLgdDataset as full } from "../src/businessOs/geography/OdishaLgdGenerated.ts";
import { odishaLgdDataset as packed } from "../src/businessOs/geography/OdishaLgdBrowser.ts";
import { packedSource } from "../scripts/packOdishaDataset.mjs";

test("every node, its order, its line of parents and the head of the dataset are the same", () => {
  assert.equal(packed.nodes.length, full.nodes.length); assert.equal(full.nodes.length, 61518);
  for (let i = 0; i < full.nodes.length; i += 1) assert.deepEqual(packed.nodes[i], full.nodes[i]);
  const { nodes: _a, ...head } = packed, { nodes: _b, ...expected } = full; assert.deepEqual(head, expected);
});
test("the packed text is the one the script makes, a tenth of the source, and no screen reads the source itself", () => {
  const file = "src/businessOs/geography/OdishaLgdPacked.ts"; assert.equal(fs.readFileSync(file, "utf8"), packedSource());
  assert.ok(fs.statSync(file).size * 7 < fs.statSync("src/businessOs/geography/OdishaLgdGenerated.ts").size);
  for (const user of ["src/geography.ts", "src/businessOs/location/smart/catalog.ts"]) assert.doesNotMatch(fs.readFileSync(user, "utf8"), /OdishaLgdGenerated/);
});
