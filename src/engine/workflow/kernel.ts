// Automations as data. A workflow is a small graph of allowlisted steps: it can branch, wait, ask a person, act and retry, but it
// can never hold code, and it can never loop. The runner is pure: it is given the time, the facts and an executor, so the
// same history always gives the same result, and the browser and a server can share it.
// The database holds the same rules (20261224160000) and is what runs a marketplace's automations; this copy serves the editor
// and the simulation. engineAutomation.test.mjs runs both on the same cases.
export type Value = string | number | boolean | null;
export type FieldType = "text" | "number" | "boolean";
export const events = {
  "order.placed": { orderId: "text", status: "text", amountMinor: "number", currency: "text", buyerOrders: "number" },
  "order.delivered": { orderId: "text", status: "text", amountMinor: "number", currency: "text" },
  "booking.made": { orderId: "text", status: "text", hoursUntilStart: "number", partySize: "number" },
  "return.requested": { orderId: "text", status: "text", amountMinor: "number", quantity: "number" },
  "case.opened": { orderId: "text", status: "text", amountMinor: "number" },
  "listing.sent": { listingId: "text", status: "text", priceMinor: "number", sellerVerified: "boolean" },
  "stock.changed": { listingId: "text", status: "text", stock: "number" },
  "request.posted": { requirementId: "text", status: "text", quotations: "number", budgetMinor: "number" },
  "task.created": { taskId: "text", status: "text" }
} as const satisfies Record<string, Record<string, FieldType>>;
export type EventKey = keyof typeof events;
export const roles = ["buyer", "seller", "marketplace-owner"] as const;
export type Role = typeof roles[number];
/** Who can be reached about an event: a listing has no buyer, and a buyer's request has no seller yet. */
export const roleFits = (event: EventKey, role: Role) => role === "marketplace-owner" || (role === "buyer" ? "orderId" in events[event] || "requirementId" in events[event] : "orderId" in events[event] || "listingId" in events[event]);
/** An order can only be cancelled or marked where the event is about one; the same for listings. */
export const actionFits = (event: EventKey, action: ActionKey) => action === "cancel_order" || action === "mark" ? "orderId" in events[event] : action !== "hold_listing" || "listingId" in events[event];
type Input = { type: "text"; max: number } | { type: "role" } | { type: "choice"; values: readonly string[] };
/** Everything a workflow may do. `needs` is the right the author must hold; `emits` is the event the action causes. */
export const actions = {
  notify: { needs: "workflow.notify", input: { to: { type: "role" }, message: { type: "text", max: 160 } } },
  create_task: { needs: "workflow.task", emits: "task.created", input: { for: { type: "role" }, title: { type: "text", max: 160 } } },
  cancel_order: { needs: "workflow.order", input: { reason: { type: "text", max: 300 } } },
  hold_listing: { needs: "workflow.listing", input: { reason: { type: "text", max: 300 } } },
  mark: { needs: "workflow.mark", input: { as: { type: "choice", values: ["urgent", "large", "first-order", "watch"] } } }
} as const satisfies Record<string, { needs: string; emits?: EventKey; input: Record<string, Input> }>;
export type ActionKey = keyof typeof actions;

export type Condition = { field: string; is: "=" | "!=" | ">" | ">=" | "<" | "<="; value: Value } | { all: Condition[] } | { any: Condition[] } | { not: Condition };
export type Step = { id: string } & (
  | { type: "if"; when: Condition; yes: string; no: string }
  | { type: "wait"; minutes: number; next: string }
  | { type: "do"; action: ActionKey; with: Record<string, string>; next: string; retry?: { times: number; minutes: number; doubling?: boolean }; failed?: string }
  | { type: "ask"; who: Role; question: string; minutes: number; yes: string; no: string; late: string }
  | { type: "end"; result: "done" | "stopped" });
export interface Workflow { schema: "engine.workflow/v1"; key: string; version: number; name: string; trigger: { type: "event"; event: EventKey } | { type: "manual"; event: EventKey } | { type: "schedule"; event: EventKey; everyMinutes: number }; start: string; steps: Step[] }
export interface WorkflowIssue { path: string; code: "invalid" | "unknown" | "duplicate" | "loop" | "unreachable" | "forbidden"; message: string }

const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const has = (o: object, k: unknown): k is string => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
const whole = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const idShape = /^[a-z][a-z0-9-]{0,39}$/, holder = /\{([^{}]*)\}/g;
const exits = (s: Step): string[] => s.type === "if" ? [s.yes, s.no] : s.type === "ask" ? [s.yes, s.no, s.late] : s.type === "do" ? [s.next, ...(s.failed ? [s.failed] : [])] : s.type === "wait" ? [s.next] : [];
const shapes: Record<Step["type"], [required: string[], optional: string[]]> = { if: [["when", "yes", "no"], []], wait: [["minutes", "next"], []], do: [["action", "with", "next"], ["retry", "failed"]], ask: [["who", "question", "minutes", "yes", "no", "late"], []], end: [["result"], []] };
const maxWait = 60 * 24 * 90;

/** Checks an untrusted document completely. Only a workflow with no issues may be stored or run. */
export function validateWorkflow(input: unknown, rights?: ReadonlySet<string>): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const add = (path: string, code: WorkflowIssue["code"], message: string) => { issues.push({ path, code, message }); };
  const keys = (o: Record<string, unknown>, path: string, required: string[], optional: string[] = []) => { for (const k of required) if (!has(o, k)) add(`${path}.${k}`, "invalid", "Missing."); for (const k of Object.keys(o)) if (!required.includes(k) && !optional.includes(k)) add(`${path}.${k}`, "unknown", "Not a known field."); };
  if (!plain(input)) return [{ path: "$", code: "invalid", message: "Not a workflow." }];
  keys(input, "$", ["schema", "key", "version", "name", "trigger", "start", "steps"]);
  if (input.schema !== "engine.workflow/v1") add("$.schema", "invalid", "Unsupported version of the format.");
  if (typeof input.key !== "string" || !idShape.test(input.key)) add("$.key", "invalid", "Use small letters, digits and hyphens.");
  if (!whole(input.version, 1, 1e6)) add("$.version", "invalid", "Use a whole number from 1.");
  if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 80) add("$.name", "invalid", "Give it a name of up to 80 characters.");
  const trigger = input.trigger;
  if (!plain(trigger) || !["event", "manual", "schedule"].includes(trigger.type as string) || !has(events, trigger.event)) { add("$.trigger", "unknown", "Choose a known trigger."); return issues; }
  keys(trigger, "$.trigger", ["type", "event", ...(trigger.type === "schedule" ? ["everyMinutes"] : [])]);
  if (trigger.type === "schedule" && !whole(trigger.everyMinutes, 15, maxWait)) add("$.trigger.everyMinutes", "invalid", "Between 15 minutes and 90 days.");
  const fields: Record<string, FieldType> = events[trigger.event as EventKey];
  if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > 50) { add("$.steps", "invalid", "Use 1 to 50 steps."); return issues; }

  const condition = (c: unknown, path: string, depth: number): void => {
    if (!plain(c) || depth > 4) return add(path, "invalid", "Not a condition, or nested too deeply.");
    const group = "all" in c ? "all" : "any" in c ? "any" : undefined;
    if (group) { keys(c, path, [group]); const list = c[group]; if (!Array.isArray(list) || !list.length || list.length > 10) return add(path, "invalid", "Use 1 to 10 conditions."); return list.forEach((x, i) => condition(x, `${path}.${group}[${i}]`, depth + 1)); }
    if ("not" in c) { keys(c, path, ["not"]); return condition(c.not, `${path}.not`, depth + 1); }
    keys(c, path, ["field", "is", "value"]);
    if (!has(fields, c.field)) return add(`${path}.field`, "unknown", "This trigger has no such field.");
    const type = fields[c.field];
    if (!["=", "!=", ">", ">=", "<", "<="].includes(c.is as string) || (type !== "number" && !["=", "!="].includes(c.is as string))) add(`${path}.is`, "invalid", "This comparison does not fit the field.");
    if (typeof c.value !== (type === "text" ? "string" : type)) add(`${path}.value`, "invalid", `Compare with a ${type}.`);
  };
  const text = (v: unknown, max: number, path: string) => {
    if (typeof v !== "string" || !v.trim() || v.length > max) return add(path, "invalid", `Write up to ${max} characters.`);
    for (const m of v.matchAll(holder)) if (!has(fields, m[1])) add(path, "unknown", `This trigger has no field "${m[1]}".`);
  };
  const steps = new Map<string, Step>();
  input.steps.forEach((s: unknown, i) => {
    const path = `$.steps[${i}]`;
    if (!plain(s) || !has(shapes, s.type)) return add(path, "unknown", "Not a known step.");
    const [required, optional] = shapes[s.type as Step["type"]], at = issues.length;
    keys(s, path, ["id", "type", ...required], optional);
    if (typeof s.id !== "string" || !idShape.test(s.id)) return add(`${path}.id`, "invalid", "Use small letters, digits and hyphens.");
    if (steps.has(s.id)) return add(`${path}.id`, "duplicate", "Another step has this id.");
    if (s.type === "if") condition(s.when, `${path}.when`, 1);
    if ((s.type === "wait" || s.type === "ask") && !whole(s.minutes, 1, maxWait)) add(`${path}.minutes`, "invalid", "Between 1 minute and 90 days.");
    if (s.type === "ask") { if (!roles.includes(s.who as Role) || !roleFits(trigger.event as EventKey, s.who as Role)) add(`${path}.who`, "unknown", "Nobody in this role is involved here."); text(s.question, 300, `${path}.question`); }
    if (s.type === "end" && s.result !== "done" && s.result !== "stopped") add(`${path}.result`, "invalid", "Use done or stopped.");
    if (s.type === "do") {
      if (!has(actions, s.action)) return add(`${path}.action`, "unknown", "Not an allowed action.");
      if (!actionFits(trigger.event as EventKey, s.action as ActionKey)) add(`${path}.action`, "invalid", "This trigger gives the action nothing to work on.");
      const action: { needs: string; input: Record<string, Input> } = actions[s.action as ActionKey];
      if (rights && !rights.has(action.needs)) add(`${path}.action`, "forbidden", `Needs the right ${action.needs}.`);
      if (!plain(s.with)) add(`${path}.with`, "invalid", "Give the action its details.");
      else { keys(s.with, `${path}.with`, Object.keys(action.input)); for (const [k, spec] of Object.entries(action.input)) { const v = s.with[k]; if (v === undefined) continue; if (spec.type === "text") text(v, spec.max, `${path}.with.${k}`); else if (!(spec.type === "role" ? roles.filter((x) => roleFits(trigger.event as EventKey, x)) as readonly string[] : spec.values).includes(v as string)) add(`${path}.with.${k}`, "unknown", "Not one of the choices."); } }
      if (s.retry !== undefined && (!plain(s.retry) || Object.keys(s.retry).filter((k) => k !== "doubling").sort().join() !== "minutes,times" || (s.retry.doubling !== undefined && typeof s.retry.doubling !== "boolean") || !whole(s.retry.times, 1, 10) || !whole(s.retry.minutes, 1, 1440))) add(`${path}.retry`, "invalid", "Up to 10 tries, 1 to 1440 minutes apart.");
    }
    if (issues.length === at || exits(s as unknown as Step).every((x) => typeof x === "string")) steps.set(s.id, s as unknown as Step);
  });
  if (typeof input.start !== "string" || !steps.has(input.start)) { add("$.start", "unknown", "Start at one of the steps."); return issues; }
  for (const s of steps.values()) for (const to of exits(s)) if (!steps.has(to)) add(`$.steps.${s.id}`, "unknown", `Leads to "${to}", which does not exist.`);
  // Depth-first walk from the start: a step met again while still open is a loop; a step never met can never run.
  const state = new Map<string, "open" | "closed">();
  const walk = (id: string) => { state.set(id, "open"); for (const to of new Set(exits(steps.get(id)!))) { if (!steps.has(to)) continue; if (state.get(to) === "open") add(`$.steps.${id}`, "loop", `Goes back to "${to}", which would never end.`); else if (!state.has(to)) walk(to); } state.set(id, "closed"); };
  walk(input.start);
  if (trigger.event === "task.created" && [...steps.values()].some((s) => s.type === "do" && s.action === "create_task")) add("$.trigger", "loop", "A workflow started by tasks may not create one.");
  for (const id of steps.keys()) if (!state.has(id)) add(`$.steps.${id}`, "unreachable", "Nothing leads to this step.");
  return issues;
}

/** Workflows that would set each other off for ever, as the chain of their keys. */
export function findChainReactions(workflows: readonly Workflow[]): string[][] {
  const next = (w: Workflow) => { const caused = new Set(w.steps.flatMap((s) => { const a: { needs: string; emits?: EventKey } | undefined = s.type === "do" ? actions[s.action] : undefined; return a?.emits ? [a.emits] : []; })); return workflows.filter((x) => x.trigger.type === "event" && caused.has(x.trigger.event)); };
  const found = new Map<string, string[]>(), closed = new Set<string>();
  const walk = (w: Workflow, path: string[]) => { const at = path.indexOf(w.key); if (at >= 0) { const loop = path.slice(at); found.set([...loop].sort().join(), loop); return; } if (closed.has(w.key)) return; for (const n of next(w)) walk(n, [...path, w.key]); closed.add(w.key); };
  workflows.forEach((w) => walk(w, []));
  return [...found.values()];
}

// ---------------------------------------------------------------- running

export type Facts = Readonly<Record<string, Value>>;
export type RunStatus = "running" | "waiting" | "asking" | "paused" | "failed" | "done" | "stopped" | "cancelled";
export interface HistoryEntry { at: number; step: string; what: string; detail?: string }
export interface Run { runId: string; workflow: string; version: number; status: RunStatus; step: string; since: number; wakeAt: number | null; tries: number; pausedFrom?: "running" | "waiting" | "asking"; history: HistoryEntry[] }
export interface Executor {
  /** The record as it is now, so a wait followed by an "if" sees what happened meanwhile. */
  facts(): Promise<Facts>;
  /** `once` is the same for every try of one step in one run; the receiver must do the work at most once for it. */
  act(action: ActionKey, input: Record<string, string>, once: string): Promise<void>;
}
/** An executor throws this when trying again cannot help. */
export class Refused extends Error {}

function meets(c: Condition, facts: Facts): boolean {
  if ("all" in c) return c.all.every((x) => meets(x, facts));
  if ("any" in c) return c.any.some((x) => meets(x, facts));
  if ("not" in c) return !meets(c.not, facts);
  const v = facts[c.field] ?? null;
  if (c.is === "=") return v === c.value;
  if (c.is === "!=") return v !== c.value;
  if (typeof v !== "number" || typeof c.value !== "number") return false; // an unknown amount never counts as large or small
  return c.is === ">" ? v > c.value : c.is === ">=" ? v >= c.value : c.is === "<" ? v < c.value : v <= c.value;
}
const fill = (text: string, facts: Facts) => text.replace(holder, (_, k: string) => String(facts[k] ?? ""));

export const startRun = (w: Workflow, runId: string, now: number): Run => {
  if (validateWorkflow(w).length) throw new Error("workflow_invalid");
  return { runId, workflow: w.key, version: w.version, status: "running", step: w.start, since: now, wakeAt: null, tries: 0, history: [{ at: now, step: w.start, what: "started" }] };
};
const note = (run: Run, at: number, what: string, detail?: string): Run => ({ ...run, history: [...run.history, { at, step: run.step, what, ...(detail ? { detail } : {}) }] });
const go = (run: Run, step: string, now: number): Run => ({ ...run, status: "running", step, since: now, wakeAt: null, tries: 0 });

/** Moves a run as far as it can go now. Save the result before calling again; calling twice at one moment changes nothing more. */
export async function advance(w: Workflow, run: Run, now: number, executor: Executor): Promise<Run> {
  if (w.key !== run.workflow || w.version !== run.version) throw new Error("workflow_version_changed"); // a run finishes on the version it began with
  const steps = new Map(w.steps.map((s) => [s.id, s]));
  while (true) {
    if (run.status === "waiting" || run.status === "asking") { if (run.wakeAt === null || run.wakeAt > now) return run; } else if (run.status !== "running") return run;
    const s = steps.get(run.step)!;
    if (s.type === "end") return note({ ...run, status: s.result, wakeAt: null }, now, s.result);
    if (s.type === "wait") {
      if (run.status === "waiting") { run = go(note(run, now, "waited"), s.next, now); continue; }
      run = note({ ...run, status: "waiting", wakeAt: now + s.minutes * 60000 }, now, "waiting"); continue;
    }
    if (s.type === "ask") {
      if (run.status === "asking") { run = go(note(run, now, "no answer in time"), s.late, now); continue; }
      run = note({ ...run, status: "asking", wakeAt: now + s.minutes * 60000 }, now, "asked", s.who); continue;
    }
    const facts = await executor.facts();
    if (s.type === "if") { const yes = meets(s.when, facts); run = go(note(run, now, yes ? "yes" : "no"), yes ? s.yes : s.no, now); continue; }
    try {
      await executor.act(s.action, Object.fromEntries(Object.entries(s.with).map(([k, v]) => [k, fill(v, facts)])), `${run.runId}:${s.id}`);
      run = go(note(run, now, "did", s.action), s.next, now);
    } catch (error) {
      const tries = run.tries + 1, detail = (error instanceof Error ? error.message : "error").slice(0, 200);
      if (!(error instanceof Refused) && s.retry && tries <= s.retry.times) { run = note({ ...run, tries, status: "waiting", wakeAt: now + Math.min(s.retry.minutes * (s.retry.doubling ? 2 ** (tries - 1) : 1), 1440) * 60000 }, now, "will try again", detail); continue; }
      run = note(run, now, "failed", detail);
      if (!s.failed) return { ...run, status: "failed", wakeAt: null };
      run = go(run, s.failed, now);
    }
  }
}
export function answer(w: Workflow, run: Run, who: Role, yes: boolean, now: number): Run {
  const s = w.steps.find((x) => x.id === run.step);
  if (run.status !== "asking" || s?.type !== "ask") throw new Error("nothing_to_answer");
  if (s.who !== who) throw new Error("wrong_role");
  if (run.wakeAt !== null && run.wakeAt <= now) throw new Error("too_late");
  return go(note(run, now, yes ? "approved" : "refused", who), yes ? s.yes : s.no, now);
}
export function pause(run: Run, now: number): Run {
  if (run.status !== "running" && run.status !== "waiting" && run.status !== "asking") throw new Error("not_active");
  return note({ ...run, pausedFrom: run.status, status: "paused", since: now }, now, "paused");
}
/** Time spent paused does not count against a wait or an answer. */
export function resume(run: Run, now: number): Run {
  if (run.status !== "paused" || !run.pausedFrom) throw new Error("not_paused");
  const { pausedFrom, ...rest } = run;
  return note({ ...rest, status: pausedFrom, wakeAt: run.wakeAt === null ? null : run.wakeAt + (now - run.since), since: now }, now, "resumed");
}
export function cancel(run: Run, now: number): Run {
  if (["done", "stopped", "cancelled"].includes(run.status)) throw new Error("already_over");
  return note({ ...run, status: "cancelled", wakeAt: null }, now, "cancelled");
}
/** After someone has looked at a failure: try the same step again. Its `once` value is unchanged. */
export function tryAgain(run: Run, now: number): Run {
  if (run.status !== "failed") throw new Error("not_failed");
  return go(note(run, now, "tried again by hand"), run.step, now);
}

/** Shows what a workflow would do with sample facts. It touches nothing, and waits pass at once. */
export async function simulate(w: Workflow, facts: Facts, answers: Readonly<Record<string, boolean | "late">> = {}): Promise<{ status: RunStatus; minutes: number; would: { after: number; action: ActionKey; input: Record<string, string> }[]; history: HistoryEntry[] }> {
  const would: { after: number; action: ActionKey; input: Record<string, string> }[] = [];
  let now = 0, run = startRun(w, "simulation", 0);
  const executor: Executor = { facts: async () => facts, act: async (action, input) => { would.push({ after: now / 60000, action, input }); } };
  while (true) {
    run = await advance(w, run, now, executor);
    if (run.status === "asking" && typeof answers[run.step] === "boolean") { const s = w.steps.find((x) => x.id === run.step)!; run = answer(w, run, s.type === "ask" ? s.who : "buyer", answers[run.step] as boolean, now); continue; }
    if ((run.status === "waiting" || run.status === "asking") && run.wakeAt !== null) { now = run.wakeAt; continue; }
    return { status: run.status, minutes: now / 60000, would, history: run.history };
  }
}
