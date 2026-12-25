// Editing a workflow without a screen: simple conditions, step changes, and undo. The screens only call these.
import { events, type Condition, type EventKey, type Step, type Workflow } from "../../workflow/kernel.ts";

/** The words each record's status can hold, so nobody has to type one. */
export const statuses: Record<EventKey, readonly string[]> = {
  "order.placed": ["placed", "accepted", "fulfilled", "completed", "cancelled"], "order.delivered": ["fulfilled", "completed"], "booking.made": ["placed", "accepted", "fulfilled", "completed", "cancelled"], "return.requested": ["requested", "approved", "rejected", "closed", "withdrawn"],
  "case.opened": ["open", "resolved", "withdrawn"], "listing.sent": ["pending", "published", "rejected", "withdrawn"], "stock.changed": ["pending", "published", "rejected", "withdrawn"], "request.posted": ["open", "awarded", "cancelled"], "task.created": ["open", "done"]
};
export type Test = Extract<Condition, { field: string }>;
export interface Checks { mode: "all" | "any"; tests: Test[] }
const isTest = (c: Condition): c is Test => "field" in c;
/** The condition as a flat list, or undefined when it is nested and must be left as it is. */
export function readChecks(c: Condition): Checks | undefined {
  if (isTest(c)) return { mode: "all", tests: [c] };
  if ("all" in c && c.all.every(isTest)) return { mode: "all", tests: c.all };
  if ("any" in c && c.any.every(isTest)) return { mode: "any", tests: c.any };
}
export const writeChecks = ({ mode, tests }: Checks): Condition => tests.length === 1 ? tests[0] : mode === "all" ? { all: tests } : { any: tests };
export function blankTest(event: EventKey, field = "status"): Test {
  const type = (events[event] as Record<string, string>)[field];
  return { field, is: "=", value: type === "number" ? 0 : type === "boolean" ? true : field === "status" ? statuses[event][0] : "" };
}
export function blankStep(type: Step["type"], id: string, next: string, event: EventKey): Step {
  if (type === "if") return { id, type, when: blankTest(event), yes: next, no: next };
  if (type === "wait") return { id, type, minutes: 1440, next };
  if (type === "ask") return { id, type, who: "marketplace-owner", question: "", minutes: 1440, yes: next, no: next, late: next };
  if (type === "do") return { id, type, action: "notify", with: { to: "marketplace-owner", message: "" }, next };
  return { id, type, result: "done" };
}
export function freshId(w: Workflow, base: string): string { let n = 1; while (w.steps.some((s) => s.id === `${base}-${n}`)) n += 1; return `${base}-${n}`; }
/** Removing a step joins whatever led to it to the step after it. */
export function removeStep(w: Workflow, id: string): Workflow {
  const gone = w.steps.find((s) => s.id === id), rest = w.steps.filter((s) => s.id !== id);
  if (!gone || !rest.length) return w;
  const after = gone.type === "if" ? gone.yes : gone.type === "ask" ? gone.yes : gone.type === "end" ? rest.find((s) => s.type === "end")?.id ?? rest[0].id : gone.next;
  const to = after === id ? rest[0].id : after, move = (x: string) => x === id ? to : x;
  return { ...w, start: move(w.start), steps: rest.map((s): Step => s.type === "if" ? { ...s, yes: move(s.yes), no: move(s.no) } : s.type === "ask" ? { ...s, yes: move(s.yes), no: move(s.no), late: move(s.late) } : s.type === "wait" ? { ...s, next: move(s.next) } : s.type === "do" ? { ...s, next: move(s.next), ...(s.failed ? { failed: move(s.failed) } : {}) } : s) };
}
/** Puts a new step before the finishing step that the last ordinary step leads to, so it is part of the path at once. */
export function addStep(w: Workflow, type: Step["type"], event: EventKey): Workflow {
  const id = freshId(w, type), end = w.steps.find((s) => s.type === "end");
  if (type === "end" || !end) return { ...w, steps: [...w.steps, blankStep(type, id, w.start, event)] };
  const last = [...w.steps].reverse().find((s) => s.type !== "end" && ("next" in s ? s.next === end.id : "yes" in s && s.yes === end.id));
  const steps = w.steps.map((s): Step => s !== last ? s : "next" in s ? { ...s, next: id } : "yes" in s ? { ...s, yes: id } : s);
  const at = steps.indexOf(steps.find((s) => s.id === end.id)!);
  return { ...w, start: last ? w.start : w.start === end.id ? id : w.start, steps: [...steps.slice(0, at), blankStep(type, id, end.id, event), ...steps.slice(at)] };
}

export interface Edits<T> { past: T[]; now: T; future: T[] }
export const edited = <T,>(e: Edits<T>, now: T): Edits<T> => ({ past: [...e.past, e.now].slice(-100), now, future: [] });
export const undone = <T,>(e: Edits<T>): Edits<T> => e.past.length ? { past: e.past.slice(0, -1), now: e.past[e.past.length - 1], future: [e.now, ...e.future] } : e;
export const redone = <T,>(e: Edits<T>): Edits<T> => e.future.length ? { past: [...e.past, e.now], now: e.future[0], future: e.future.slice(1) } : e;
