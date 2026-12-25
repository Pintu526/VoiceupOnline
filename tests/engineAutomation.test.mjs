// Automations on real PostgreSQL: the same rules as the kernel, events, retries, people, isolation and two schedulers at once.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip } from "./support/nativePg.mjs";
import { CONTACT, OD, startCommerce } from "./support/engineCommerce.mjs";
import { advance, answer, startRun, validateWorkflow } from "../src/engine/workflow/kernel.ts";
import { workflowTemplates } from "../src/engine/workflow/templates.ts";

const clone = (x) => structuredClone(x), T = Object.fromEntries(workflowTemplates.map((w) => [w.key, w]));
const wf = (key, event, steps, trigger = { type: "event", event }) => ({ schema: "engine.workflow/v1", key, version: 1, name: key, trigger, start: steps[0].id, steps });
const end = { id: "end", type: "end", result: "done" };

test("automations", { skip: nativeSkip, timeout: 170000 }, async (t) => {
  const s = await startCommerce(), { a, b, asha, bina, buyer, other, admin } = s, owner = a.owner;
  const save = (w, rev = null, who = owner) => who.rpc("voiceup_engine_market_save_workflow", { ...a.inst, p_definition: w, p_expected_revision: rev });
  const set = (x, version, who = owner) => who.rpc("voiceup_engine_market_set_workflow", { p_workflow_id: x.workflowId, p_version: version, p_expected_revision: x.revision });
  const on = async (w) => { const x = await save(w); return { ...x, ...(await set(x, x.version)) }; };
  const service = await s.as("service_role");
  const tick = async (c = service) => (await c.query("SELECT public.voiceup_engine_workflow_tick() r")).rows[0].r;
  const later = (minutes) => admin.query("UPDATE engine.workflow_run SET wake_at = wake_at - make_interval(mins => $1), since = since - make_interval(mins => $1) WHERE status IN ('running', 'waiting', 'asking')", [minutes]);
  const runs = async (id, who = owner) => who.rpc("voiceup_engine_market_workflow_runs", { ...a.inst, p_workflow_id: id });
  const whats = (r) => r.history.map((h) => h.what);
  const chair = await s.offer(asha, { stock: 500 });
  let n = 0;
  const order = async (who = buyer, quantity = 1, listing = chair) => who.rpc("voiceup_engine_market_place_order", { p_listing_id: listing.id, p_quantity: quantity, p_seen_price_minor: listing.priceMinor ?? 100000, p_territory: OD, p_scheduled_for: null, p_idempotency_key: `auto-order-${n += 1}` });
  const no = (p, status, code) => assert.rejects(p, (e) => { assert.equal(e.code, `EN${status}`, e.message); if (code) assert.equal(e.message, code); return true; });
  const clear = async (x) => { await set({ ...x, revision: (await owner.rpc("voiceup_engine_market_workflows", a.inst)).find((w) => w.workflowId === x.workflowId).revision }, null); };
  try {
    await t.test("the database and the editor accept and refuse exactly the same documents", async () => {
      const edits = [(w) => w, (w) => { w.steps[5].next = "first-day"; }, (w) => { w.steps[0].next = "nowhere"; }, (w) => { w.steps.push({ id: "alone", type: "end", result: "done" }); }, (w) => { w.steps[1].id = "first-day"; }, (w) => { w.steps[2].action = "run_sql"; }, (w) => { w.steps[2].script = "x"; },
        (w) => { w.steps[2].with.message = "{password}"; }, (w) => { w.steps[2].with.message = " "; }, (w) => { w.steps[2].with.message = "x".repeat(161); }, (w) => { w.steps[2].with.to = "saas-owner"; }, (w) => { w.steps[2].with.extra = "x"; }, (w) => { w.steps[1].when = { field: "status", is: ">", value: 3 }; }, (w) => { w.steps[1].when = { field: "amountMinor", is: ">", value: 3 }; },
        (w) => { w.steps[1].when = { field: "constructor", is: "=", value: "x" }; }, (w) => { w.steps[1].when = { all: [] }; }, (w) => { w.steps[1].when = { any: [{ not: { all: [{ not: { field: "status", is: "=", value: "x" } }] } }] }; }, (w) => { w.steps[1].when = { any: [{ not: { all: [{ field: "status", is: "=", value: "x" }] } }] }; }, (w) => { w.steps[1].when = null; },
        (w) => { w.steps[0].minutes = 0.5; }, (w) => { w.steps[0].minutes = "5"; }, (w) => { w.steps[0].minutes = 1e9; }, (w) => { w.steps[2].retry = { times: 11, minutes: 1 }; }, (w) => { w.steps[2].retry = { times: 1, minutes: 1, doubling: "yes" }; }, (w) => { w.steps[2].retry = { times: 1 }; }, (w) => { w.steps[2].failed = "end-nowhere"; }, (w) => { w.steps[2].failed = "finished"; },
        (w) => { w.trigger = { type: "event", event: "nothing" }; }, (w) => { w.trigger = { type: "schedule", event: "order.placed" }; }, (w) => { w.trigger = { type: "schedule", event: "order.placed", everyMinutes: 5 }; }, (w) => { w.trigger = { type: "schedule", event: "order.placed", everyMinutes: 60 }; }, (w) => { w.trigger = { type: "event", event: "listing.sent" }; },
        (w) => { w.trigger.event = "task.created"; }, (w) => { w.start = "gone"; }, (w) => { w.key = "Bad Key"; }, (w) => { w.name = ""; }, (w) => { w.name = "{x}"; }, (w) => { w.schema = "v2"; }, (w) => { delete w.version; }, (w) => { w.more = 1; }, (w) => { w.steps = []; }, (w) => { w.steps = Array.from({ length: 51 }, (_, i) => ({ id: `s${i}`, type: "end", result: "done" })); }, (w) => { w.steps[6].result = "maybe"; }, (w) => { w.steps[1].yes = 5; }];
      const documents = [...workflowTemplates.flatMap((w) => edits.map((f) => { const c = clone(w); try { f(c); } catch { return null; } return c; })), null, 5, "x", [], {}, { steps: null }, wf("chain", "task.created", [{ id: "a", type: "do", action: "create_task", with: { for: "marketplace-owner", title: "t" }, next: "end" }, end]),
        wf("wide", "order.placed", [...Array.from({ length: 48 }, (_, i) => ({ id: `s${i}`, type: "if", when: { field: "status", is: "=", value: "x" }, yes: i < 47 ? `s${i + 1}` : "end", no: i < 46 ? `s${i + 2}` : "end" })), end])].filter((d) => d !== undefined);
      let good = 0, bad = 0;
      for (const d of documents) {
        const js = validateWorkflow(d).length === 0, { rows: [{ p }] } = await admin.query("SELECT engine.workflow_problem($1) p", [JSON.stringify(d)]);
        assert.equal(p === null, js, `${p} / ${JSON.stringify(validateWorkflow(d)[0])} / ${JSON.stringify(d)?.slice(0, 300)}`); if (js) good += 1; else bad += 1;
      }
      assert.ok(good > 20 && bad > 100, `${good} good, ${bad} bad`);
    });
    await t.test("only an administrator of the marketplace may see, save or turn on a workflow; edits do not overwrite each other", async () => {
      const low = await save(T["low-stock"]);
      for (const who of [asha, buyer, b.owner, s.decor, s.voiceup]) { await no(who.rpc("voiceup_engine_market_workflows", a.inst), 404); await no(save(T["low-stock"], low.revision, who), 404); await no(set(low, 1, who), 404, "workflow_not_found"); await no(runs(null, who), 404); }
      await no(save({ ...T["low-stock"], steps: [] }, low.revision), 422, "workflow_invalid"); await no(save(T["low-stock"], 99), 409); await no(save(T["low-stock"]), 409, "workflow_revision_conflict");
      const second = await save({ ...T["low-stock"], name: "Low" }, low.revision); assert.equal(second.version, 2); await no(set(second, 9), 404);
      const [row] = await owner.rpc("voiceup_engine_market_workflows", a.inst); assert.equal(row.liveVersion, null); assert.equal(row.versions.length, 2); assert.equal(row.definition.version, 2);
      const anon = await s.as("anon"); for (const f of ["tick()", "advance('00000000-0000-4000-8000-000000000000', now())"]) await assert.rejects(anon.query(`SELECT ${f.startsWith("tick") ? "public.voiceup_engine_workflow_" : "engine.workflow_"}${f}`), /permission denied/);
      await assert.rejects(owner.client.query("SELECT public.voiceup_engine_workflow_tick()"), /permission denied/);
    });
    await t.test("an unaccepted order: a reminder after a day, a task after two, each once; the seller's accepting ends it", async () => {
      const x = await on(T["order-not-accepted"]), first = await order(), second = await order();
      assert.equal((await runs(x.workflowId)).length, 2); await tick(); let [r] = (await runs(x.workflowId)).filter((q) => q.status === "waiting"); assert.deepEqual(whats(r), ["started", "waiting"]);
      assert.deepEqual(await tick(), { moved: 0, started: 0, broken: 0 });
      await s.step(asha, second.orderId, "accepted"); await later(1441); await tick(); await tick();
      const news = async (who) => (await who.rpc("voiceup_engine_market_notices", { ...a.inst, p_read_up_to: null })).notices.filter((q) => q.kind.startsWith("workflow"));
      assert.deepEqual((await news(asha)).map((q) => [q.kind, q.subjectId]), [["workflow_order", first.orderId]]); assert.deepEqual(await news(buyer), []);
      await later(1441); await tick(); await tick();
      assert.deepEqual((await runs(x.workflowId)).map((q) => q.status), ["done", "done"]);
      const { tasks } = await owner.rpc("voiceup_engine_market_tasks", a.inst); assert.deepEqual(tasks.map((q) => q.title), [`Order ${first.orderId} has waited two days`]); assert.equal(tasks[0].orderId, null, "an operator is not handed the order itself");
      for (const who of [asha, buyer, b.owner]) { assert.deepEqual((await who.rpc("voiceup_engine_market_tasks", a.inst)).tasks, []); await no(who.rpc("voiceup_engine_market_finish_task", { p_task_id: tasks[0].taskId }), 404); }
      await owner.rpc("voiceup_engine_market_finish_task", { p_task_id: tasks[0].taskId }); assert.deepEqual((await owner.rpc("voiceup_engine_market_tasks", a.inst)).tasks, []); await clear(x);
    });
    await t.test("a question goes only to the person asked; refusing cancels the order and returns the stock, in the owner's name", async () => {
      const x = await on(T["large-order-check"]), big = await s.offer(asha, { title: "Teak bed", priceMinor: 6000000, stock: 5 }); big.priceMinor = 6000000;
      const o = await order(other, 1, big); await tick(); const { questions: [q] } = await owner.rpc("voiceup_engine_market_tasks", a.inst); assert.match(q.question, /large order/);
      for (const who of [asha, other, b.owner]) { assert.deepEqual((await who.rpc("voiceup_engine_market_tasks", a.inst)).questions, []); await no(who.rpc("voiceup_engine_market_answer_workflow", { p_run_id: q.runId, p_step: q.step, p_yes: true }), 404); }
      await no(owner.rpc("voiceup_engine_market_answer_workflow", { p_run_id: q.runId, p_step: "mark", p_yes: true }), 422, "question_closed");
      await owner.rpc("voiceup_engine_market_answer_workflow", { p_run_id: q.runId, p_step: q.step, p_yes: false }); await no(owner.rpc("voiceup_engine_market_answer_workflow", { p_run_id: q.runId, p_step: q.step, p_yes: true }), 404);
      assert.equal(await s.stock(big.id), 4); await tick(); assert.equal(await s.stock(big.id), 5); assert.equal((await s.orderOf(other, o.orderId)).status, "cancelled");
      const { rows: [e] } = await admin.query("SELECT actor, detail FROM engine.trade_event WHERE subject_id = $1 AND action = 'cancelled'", [o.orderId]); assert.equal(e.actor, owner.id); assert.equal(e.detail.workflow, "large-order-check");
      assert.equal((await runs(x.workflowId))[0].status, "stopped");
      const again = await order(other, 1, big); await tick(); await later(13 * 60); await tick(); assert.equal((await admin.query("SELECT mark FROM engine.order_mark WHERE order_id = $1", [again.orderId])).rows.length, 0, "a second order is not a first one"); await clear(x);
    });
    await t.test("trouble is tried again with growing pauses, then waits for a person; a refusal is not repeated; the work is done once", async () => {
      const x = await on(wf("watch", "order.placed", [{ id: "mark", type: "do", action: "mark", with: { as: "watch" }, retry: { times: 2, minutes: 10, doubling: true }, next: "end" }, end]));
      await admin.query("ALTER TABLE engine.order_mark ADD CONSTRAINT broken CHECK (mark <> 'watch')");
      const o = await order(); await tick(); const gap = async () => (await admin.query("SELECT round(extract(epoch FROM wake_at - since) / 60) g FROM engine.workflow_run WHERE workflow_id = $1", [x.workflowId])).rows[0].g;
      assert.equal(Number(await gap()), 10); await later(11); await tick(); let [r] = await runs(x.workflowId); assert.equal(r.history.filter((h) => h.what === "will try again").length, 2);
      await later(12); await tick(); assert.equal((await runs(x.workflowId))[0].status, "waiting", "the second pause is longer"); await later(12); await tick(); [r] = await runs(x.workflowId); assert.equal(r.status, "failed"); assert.match(r.history.at(-1).detail, /broken/); assert.equal((await owner.rpc("voiceup_engine_market_notices", { ...a.inst, p_read_up_to: null })).notices[0].kind, "workflow_failed");
      await admin.query("ALTER TABLE engine.order_mark DROP CONSTRAINT broken");
      await no(asha.rpc("voiceup_engine_market_control_run", { p_run_id: r.runId, p_action: "retry", p_expected_revision: r.revision }), 404); await no(owner.rpc("voiceup_engine_market_control_run", { p_run_id: r.runId, p_action: "resume", p_expected_revision: r.revision }), 422);
      await owner.rpc("voiceup_engine_market_control_run", { p_run_id: r.runId, p_action: "retry", p_expected_revision: r.revision }); await tick(); assert.equal((await runs(x.workflowId))[0].status, "done"); assert.equal((await admin.query("SELECT count(*)::int n FROM engine.order_mark WHERE order_id = $1", [o.orderId])).rows[0].n, 1); await clear(x);
      const y = await on(wf("undo", "order.delivered", [{ id: "cancel", type: "do", action: "cancel_order", with: { reason: "x" }, retry: { times: 5, minutes: 1 }, failed: "tell", next: "end" }, { id: "tell", type: "do", action: "notify", with: { to: "marketplace-owner", message: "Could not cancel" }, next: "end" }, end]));
      await s.step(asha, o.orderId, "accepted"); await s.step(asha, o.orderId, "fulfilled"); await tick(); [r] = await runs(y.workflowId); assert.deepEqual(whats(r), ["started", "failed", "did", "done"]); assert.equal((await s.orderOf(buyer, o.orderId)).status, "fulfilled"); await clear(y);
    });
    await t.test("pausing stops the clock, cancelling is final, and a stale screen cannot act", async () => {
      const x = await on(wf("slow", "order.placed", [{ id: "wait", type: "wait", minutes: 60, next: "end" }, end])); await order(); await tick(); let [r] = await runs(x.workflowId);
      const act = (action) => owner.rpc("voiceup_engine_market_control_run", { p_run_id: r.runId, p_action: action, p_expected_revision: r.revision });
      await act("pause"); await no(act("pause"), 409); await admin.query("UPDATE engine.workflow_run SET since = since - interval '5 hours', wake_at = wake_at - interval '5 hours' WHERE run_id = $1", [r.runId]); await tick(); [r] = await runs(x.workflowId); assert.equal(r.status, "paused");
      await act("resume"); await tick(); [r] = await runs(x.workflowId); assert.equal(r.status, "waiting"); assert.ok(Date.parse(r.wakeAt) - Date.now() > 55 * 60000); await act("cancel"); [r] = await runs(x.workflowId); await no(act("cancel"), 422); await later(100); await tick(); assert.equal((await runs(x.workflowId))[0].status, "cancelled"); await clear(x);
    });
    await t.test("a run finishes on the version it began with; turning a workflow off starts nothing new", async () => {
      const w = wf("ver", "order.placed", [{ id: "wait", type: "wait", minutes: 60, next: "tell" }, { id: "tell", type: "do", action: "create_task", with: { for: "seller", title: "version one" }, next: "end" }, end]); let x = await on(w); const o = await order(); await tick();
      const w2 = clone(w); w2.steps[1].with.title = "version two"; const y = await save(w2, x.revision); x = { ...y, ...(await set(y, 2)) }; await order(buyer); await tick(); await later(61); await tick();
      const { tasks } = await asha.rpc("voiceup_engine_market_tasks", a.inst); assert.deepEqual(tasks.map((q) => q.title).sort(), ["version one", "version two"]); assert.equal(tasks[0].orderId, o.orderId, "the seller may open their own order"); const before = (await runs(x.workflowId)).length; await clear(x); await order(); assert.equal((await runs(x.workflowId)).length, before);
    });
    await t.test("an event caused by a workflow may start another, never without end", async () => {
      const made = await on(wf("made", "order.placed", [{ id: "a", type: "do", action: "create_task", with: { for: "marketplace-owner", title: "check" }, next: "end" }, end])), seen = await on(wf("seen", "task.created", [{ id: "a", type: "do", action: "notify", with: { to: "marketplace-owner", message: "A task {status}" }, next: "end" }, end]));
      await order(); await tick(); await tick(); const [r] = await runs(seen.workflowId); assert.equal(r.status, "done"); assert.equal((await admin.query("SELECT depth FROM engine.workflow_run WHERE run_id = $1", [r.runId])).rows[0].depth, 2);
      await no(save(wf("self", "task.created", [{ id: "a", type: "do", action: "create_task", with: { for: "marketplace-owner", title: "again" }, next: "end" }, end])), 422, "workflow_invalid"); await clear(made); await clear(seen);
    });
    await t.test("two schedulers at once do each run once", async () => {
      const x = await on(wf("race", "order.placed", [{ id: "a", type: "do", action: "create_task", with: { for: "marketplace-owner", title: "race {orderId}" }, next: "end" }, end])); for (let i = 0; i < 6; i += 1) await order(i % 2 ? buyer : other);
      const more = await Promise.all([1, 2, 3, 4].map(() => s.as("service_role"))); const moved = await Promise.all(more.map((c) => tick(c))); await tick(); assert.equal(moved.reduce((q, r) => q + r.moved, 0) >= 6 && moved.every((r) => r.broken === 0), true);
      assert.equal((await admin.query("SELECT count(*)::int n, count(DISTINCT subject_id)::int d FROM engine.workflow_task WHERE title LIKE 'race%'")).rows[0].n, 6); await clear(x);
    });
    await t.test("schedules look at open records on time; a manual start works on one open record, once per press", async () => {
      const x = await on(wf("sweep", "stock.changed", [{ id: "low", type: "if", when: { field: "stock", is: "<", value: 1000 }, yes: "tell", no: "end" }, { id: "tell", type: "do", action: "notify", with: { to: "seller", message: "{stock} left" }, next: "end" }, end], { type: "schedule", event: "stock.changed", everyMinutes: 60 }));
      const r1 = await tick(); assert.ok(r1.started >= 2); assert.equal((await tick()).started, 0); await admin.query("UPDATE engine.workflow SET next_at = now() - interval '30 seconds' WHERE workflow_id = $1", [x.workflowId]); assert.equal((await tick()).started, r1.started); await clear(x);
      const m = await on(wf("hand", "order.placed", [{ id: "a", type: "do", action: "mark", with: { as: "urgent" }, next: "end" }, end], { type: "manual", event: "order.placed" })), o = await order(); const run = (who, id, key = "press-0001") => who.rpc("voiceup_engine_market_run_workflow", { p_workflow_id: m.workflowId, p_subject_id: id, p_idempotency_key: key });
      const one = await run(owner, o.orderId); assert.deepEqual(await run(owner, o.orderId), one); await no(run(asha, o.orderId), 404); await no(run(owner, a.installationId), 404, "subject_not_found"); await tick(); assert.equal((await runs(m.workflowId)).length, 1); await clear(m);
    });
    await t.test("a paused marketplace keeps its runs; a workflow stops acting when the person who turned it on loses the right", async () => {
      const x = await on(wf("rights", "order.placed", [{ id: "wait", type: "wait", minutes: 5, next: "a" }, { id: "a", type: "do", action: "mark", with: { as: "watch" }, next: "end" }, end])); const o = await order(); await tick(); await later(6);
      await admin.query("BEGIN"); await admin.query("CREATE OR REPLACE FUNCTION engine.marketplace_live(p_installation uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, engine AS $$ SELECT false $$"); assert.deepEqual((await admin.query("SELECT public.voiceup_engine_workflow_tick() r")).rows[0].r, { moved: 0, started: 0, broken: 0 }); await admin.query("ROLLBACK");
      await admin.query("UPDATE engine.workflow SET live_by = $2 WHERE workflow_id = $1", [x.workflowId, asha.id]); await tick(); const [r] = await runs(x.workflowId); assert.equal(r.status, "failed"); assert.equal(r.history.at(-1).detail, "owner_no_longer_allowed"); assert.equal((await admin.query("SELECT count(*)::int n FROM engine.order_mark WHERE order_id = $1", [o.orderId])).rows[0].n, 0);
    });
    await t.test("the database and the kernel walk every template the same way", async () => {
      // The database is given each run's clock; the kernel gets the same facts. Both must take the same path to the same end.
      const ids = { "order.placed": (await order()).orderId, "stock.changed": chair.id }; let compared = 0;
      for (const w of workflowTemplates.filter((q) => ids[q.trigger.event])) for (const reply of [true, false, null]) {
        await admin.query("BEGIN");
        const key = w.key, { rows: [{ workflow_id: id }] } = await admin.query("INSERT INTO engine.workflow (installation_id, key, name) VALUES ($1, $2, 'x') RETURNING workflow_id", [a.installationId, `${key}-x`]); await admin.query("INSERT INTO engine.workflow_version VALUES ($1, 1, $2, $3)", [id, JSON.stringify(w), owner.id]);
        await admin.query("UPDATE engine.workflow SET live_version = 1, live_by = $2, event = $3, trigger_type = 'event' WHERE workflow_id = $1", [id, owner.id, w.trigger.event]);
        if (key === "large-order-check") await admin.query("UPDATE engine.trade_order SET amount_minor = 9000000 WHERE order_id = $1", [ids["order.placed"]]);
        const start = Date.UTC(2030, 0, 1); const { rows: [{ r: runId }] } = await admin.query("SELECT engine.workflow_start(w, $2, 'parity', 1) r FROM engine.workflow w WHERE workflow_id = $1", [id, ids[w.trigger.event]]);
        const factsAt = async (now) => (await admin.query("SELECT engine.workflow_facts($1, $2, $3) f", [w.trigger.event, ids[w.trigger.event], new Date(now)])).rows[0].f;
        let run = startRun(w, runId, start), now = start; const did = [];
        for (let i = 0; i < 8 && !["done", "stopped", "failed"].includes(run.status); i += 1) {
          const f = await factsAt(now); run = await advance(w, run, now, { facts: async () => f, act: async (action, input) => { did.push([action, input]); } });
          await admin.query("SELECT engine.workflow_advance($1, $2)", [runId, new Date(now)]);
          if (run.status === "asking" && reply !== null) { run = answer(w, run, "marketplace-owner", reply, now); const ask = w.steps.find((q) => q.type === "ask"); await admin.query("INSERT INTO engine.workflow_history (run_id, at, step, what) VALUES ($1, $2, $3, $4)", [runId, new Date(now), ask.id, reply ? "approved" : "refused"]); await admin.query("UPDATE engine.workflow_run SET status = 'running', step = $2 WHERE run_id = $1", [runId, reply ? ask.yes : ask.no]); }
          else if (run.wakeAt) now = run.wakeAt;
        }
        const sql = (await admin.query("SELECT step, what FROM engine.workflow_history WHERE run_id = $1 ORDER BY history_id", [runId])).rows.map((q) => [q.step, q.what]), acts = (await admin.query("SELECT action, input FROM engine.workflow_action WHERE run_id = $1", [runId])).rows.map((q) => [q.action, q.input]);
        assert.deepEqual(sql, run.history.map((h) => [h.step, h.what]), key); const by = (x, y) => (x[0] < y[0] ? -1 : 1); assert.deepEqual(acts.sort(by), did.sort(by), key); compared += 1; await admin.query("ROLLBACK");
      }
      assert.ok(compared >= 9);
    });
    await t.test("another marketplace's runs, tables and rollback are out of reach", async () => {
      assert.deepEqual(await b.owner.rpc("voiceup_engine_market_workflow_runs", b.inst), []); assert.deepEqual(await b.owner.rpc("voiceup_engine_market_tasks", a.inst), { questions: [], tasks: [] });
      for (const table of ["workflow", "workflow_version", "workflow_run", "workflow_history", "workflow_action", "workflow_task", "order_mark"]) await assert.rejects(owner.client.query(`SELECT * FROM engine.${table}`), /permission denied/);
      await assert.rejects(admin.query("UPDATE engine.workflow_history SET what = 'x'"), /append|immutable|not/i);
      await assert.rejects(admin.query(readFileSync(new URL("../supabase/rollbacks/20261224160000_engine_automation.rollback.sql", import.meta.url), "utf8")), /rollback refused/); await admin.query("ROLLBACK");
    });
    void CONTACT; void bina;
  } finally { await s.stop(); }
});
