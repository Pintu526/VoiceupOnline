// The server's half of the writing help: asks the database whether this person may, tells the cost before anything chargeable, calls the
// model, checks the answer and writes down what it cost. It keeps neither the question nor the answer. Not deployed anywhere.
import type { Model } from "./providers.ts";
import { askFor, checkAnswer, helperTasks, validInput, type HelperTask } from "./writing.ts";
import { isRecord } from "../platform/read.ts";

export interface HelperHost { model?: Model; userRpc<T>(name: string, args: Record<string, unknown>): Promise<T>; serviceRpc<T>(name: string, args: Record<string, unknown>): Promise<T>; timeoutMs?: number }
export type HelperReply = { status: number; body: Record<string, unknown> };
const reply = (status: number, body: Record<string, unknown>): HelperReply => ({ status, body });
export async function answerHelper(h: HelperHost, input: unknown): Promise<HelperReply> {
  if (!isRecord(input) || !/^[0-9a-f-]{36}$/.test(String(input.installationId))) return reply(400, { error: "invalid_ai_request" });
  if (input.task === "status") return reply(200, { connected: Boolean(h.model), practice: h.model?.simulated ?? false });
  if (!helperTasks.includes(input.task as HelperTask) || !validInput(input.task, input.input) || !/^[A-Za-z0-9-]{8,100}$/.test(String(input.key))) return reply(400, { error: "invalid_ai_request" });
  if (!h.model) return reply(503, { error: "ai_not_connected" });
  const task = input.task as HelperTask, asked = askFor(task, input.input as never), cost = h.model.estimate(asked);
  if (![cost.costMinor, cost.inputTokens, cost.outputTokens].every((n) => Number.isFinite(n) && n >= 0) || (cost.costMinor && cost.currency !== "INR")) return reply(503, { error: "ai_price_unknown" });
  // Shopping help is agreed to by the marketplace's monthly limit; whoever writes sees the most it can cost and says yes first.
  if (cost.costMinor && task !== "search" && task !== "picture" && !(typeof input.agreedMinor === "number" && input.agreedMinor >= cost.costMinor)) return reply(200, { costMinor: cost.costMinor });
  let runId: string;
  try { ({ runId } = await h.userRpc<{ runId: string }>("voiceup_engine_market_ai_begin", { p_installation_id: input.installationId, p_task: task, p_provider: h.model.id, p_simulated: h.model.simulated, p_estimate_minor: cost.costMinor, p_request_key: input.key })); }
  catch (e) { const x = e as { code?: string; message?: string }, status = Number(/^EN(\d{3})$/.exec(x.code ?? "")?.[1] ?? 500); return reply(status, { error: status === 500 ? "not_available" : x.message }); }
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), h.timeoutMs ?? 40000), end = (done: boolean, spent: number, problem: string | null) => h.serviceRpc("voiceup_engine_ai_end", { p_run_id: runId, p_done: done, p_cost_minor: spent, p_problem: problem });
  try {
    const got = await Promise.race([h.model.ask(asked, stop.signal), new Promise<never>((_, no) => { stop.signal.addEventListener("abort", () => no(new Error("ai_too_slow")), { once: true }); })]), answer = checkAnswer(task, input.input as never, got.answer);
    await end(true, got.usage.costMinor, null); return reply(200, { answer, practice: h.model.simulated });
  } catch (e) {
    // It may have been charged although nothing useful came back, so the limit counts the full estimate.
    const said = e instanceof Error && /^ai_[a-z0-9_]{2,40}$/.test(e.message) ? e.message : "ai_answer_not_usable"; await end(false, /^ai_refused/.test(said) ? 0 : cost.costMinor, said); return reply(502, { error: said });
  } finally { clearTimeout(timer); }
}
/** A stand-in for tests and for one computer. It is fixed rules, not a language model, and every screen that shows its answer says so. */
export function practiceModel(): Model {
  const nothing = { inputTokens: 0, outputTokens: 0, costMinor: 0, currency: "INR" };
  return { id: "practice", simulated: true, estimate: () => nothing, async ask(p) {
    const inside = (name: string) => (new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(p.user)?.[1] ?? "").split("\n").filter(Boolean), keys = Object.keys((p.schema as { properties: object }).properties);
    if (p.picture) return { answer: { words: "", category: "" }, usage: nothing };
    if (keys.includes("points")) return { answer: { points: inside("figures").slice(1, 4) }, usage: nothing };
    if (keys.includes("words")) { const q = inside("question").join(" "), price = /(?:under|below|less than|से कम|ତଳେ)?\s*(?:rs\.?|₹|inr)?\s*(\d[\d,]*)/i.exec(q); return { answer: { words: q.replace(/\b(i|need|want|show|me|a|an|the|some|under|below|less|than|rs|rupees|for|please|now|cheap)\b|[\d,₹.?!]+/gi, " ").trim(), category: "", maxPrice: price ? Number(price[1].replace(/,/g, "")) : 0, available: /\bnow\b/i.test(q) }, usage: nothing }; }
    const title = (inside("title")[0] ?? inside("seller")[0] ?? "").trim(), rest = (inside("description").length ? inside("description") : inside("seller").slice(1)).join(". "); return { answer: Object.fromEntries(keys.map((k) => [k, { title, description: rest }])), usage: nothing };
  } };
}
