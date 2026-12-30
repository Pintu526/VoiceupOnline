import test from "node:test";
import assert from "node:assert/strict";
import {combineRights, splitRights} from "../src/engine/saas/model.ts";

const key = r => JSON.stringify([r.territory, r.category, !!r.exclusive]);
const pairs = rows => rows.map(key).sort();
for (const exclusive of [false, true]) {
  const grid = combineRights([["in","odisha"],["in","bihar"]], [["milk"],["ghee"]], exclusive);
  test("Duplicate cannot stand in for missing licence, exclusive=" + exclusive, () => {
    assert.equal(splitRights([grid[0],grid[0],grid[1],grid[2]]), undefined);
  });
  test("Every accepted combination round-trips exactly, exclusive=" + exclusive, () => {
    // Exhaust all ordered selections of four entries from the four possible pairs.
    for(let n=0;n<256;n++){
      const input = [0,2,4,6].map(shift => grid[(n >> shift) & 3]);
      const result = splitRights(input);
      assert.equal(!!result, new Set(pairs(input)).size === 4);
      if(result) assert.deepEqual(pairs(combineRights(result.territories,result.categories,result.exclusive)),pairs(input));
    }
  });
}
test("Do not flatten mixed exclusivity or incomplete combinations", () => {
  const grid = combineRights([[],["in"]],[[],["ghee"]],true);
  assert.equal(splitRights(grid.slice(1)),undefined);
  assert.equal(splitRights([...grid.slice(1),{...grid[0],exclusive:false}]),undefined);
  assert.deepEqual(splitRights(grid),{territories:[[],["in"]],categories:[[],["ghee"]],exclusive:true});
});
test("Path boundaries survive when a segment contains a slash", () => {
  const rights = combineRights([["in/odisha"],["in","odisha"]],[["milk"]],false);
  assert.deepEqual(splitRights(rights)?.territories,[["in/odisha"],["in","odisha"]]);
});
