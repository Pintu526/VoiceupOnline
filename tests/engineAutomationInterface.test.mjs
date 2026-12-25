// The automation editor's parts that need no database: wording, editing, undo and that no edit can hide a problem.
import test from "node:test";
import assert from "node:assert/strict";
import { automationCopy, templateNames, translateAutomation } from "../src/engine/saas/automation/copy.ts";
import { addStep, blankTest, edited, readChecks, redone, removeStep, statuses, undone, writeChecks } from "../src/engine/saas/automation/draft.ts";
import { actions, events, roleFits, roles, validateWorkflow } from "../src/engine/workflow/kernel.ts";
import { workflowTemplates } from "../src/engine/workflow/templates.ts";

test("every automation text exists in three languages with the same blanks, and every choice has a name", () => {
  for (const [key, row] of Object.entries(automationCopy)) { assert.equal(row.length, 3, key); row.forEach((x) => assert.ok(x.trim(), key)); assert.equal(new Set(row.map((x) => (x.match(/\{\w+\}/g) ?? []).sort().join())).size, 1, key); assert.match(row[1], /[\u0900-\u097f]/, key); assert.match(row[2], /[\u0b00-\u0b7f]/, key); }
  for (const [event, fields] of Object.entries(events)) { assert.ok(automationCopy[`e_${event}`]); for (const f of Object.keys(fields)) assert.ok(automationCopy[`f_${f}`], f); }
  for (const [a, { input }] of Object.entries(actions)) { assert.ok(automationCopy[`a_${a}`]); for (const [k, spec] of Object.entries(input)) { assert.ok(automationCopy[`i_${k}`], k); for (const v of spec.values ?? []) assert.ok(automationCopy[`m_${v}`], v); } }
  for (const v of Object.values(statuses).flat()) assert.ok(automationCopy[`v_${v}`], v);
  for (const w of workflowTemplates) assert.ok(translateAutomation("or")(templateNames[w.key]));
  assert.match(automationCopy.intro[0], /nothing is sent by email or phone/);
});
test("adding and removing steps keeps every template whole", () => {
  for (const w of workflowTemplates) for (const type of ["wait", "if", "end"]) {
    const more = addStep(w, type, w.trigger.event); assert.equal(more.steps.length, w.steps.length + 1);
    const problems = validateWorkflow(more).map((i) => i.code).filter((x) => !(false)); assert.deepEqual([...new Set(problems)], type === "end" ? ["unreachable"] : [], `${w.key} ${type}`);
    const back = removeStep(more, more.steps.find((s) => !w.steps.some((x) => x.id === s.id)).id); assert.deepEqual(validateWorkflow(back), [], `${w.key} ${type} removed`);
  }
  for (const w of workflowTemplates) for (const s of w.steps) assert.ok(validateWorkflow(removeStep(w, s.id)).every((i) => ["unreachable", "loop"].includes(i.code)), `${w.key} without ${s.id} only ever reports a path problem`);
});
test("conditions read and write the same; nested ones are left alone; undo and redo step through edits", () => {
  const one = { field: "status", is: "=", value: "x" }, two = { any: [one, blankTest("order.placed", "amountMinor")] };
  assert.deepEqual(writeChecks(readChecks(one)), one); assert.deepEqual(writeChecks(readChecks(two)), two); assert.equal(readChecks({ all: [{ not: one }] }), undefined); assert.deepEqual(blankTest("listing.sent", "sellerVerified").value, true);
  let e = { past: [], now: 1, future: [] }; e = edited(edited(e, 2), 3); assert.equal(undone(e).now, 2); assert.equal(redone(undone(undone(e))).now, 2); assert.equal(edited(undone(e), 9).future.length, 0); assert.equal(undone(undone(undone(undone(e)))).now, 1);
  assert.deepEqual(roles.filter((r) => roleFits("stock.changed", r)), ["seller", "marketplace-owner"]);
});
