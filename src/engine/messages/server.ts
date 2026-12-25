// Sends what is waiting, once each. The database decides about later tries and forgets the code as soon as it left. Not deployed anywhere.
import { messageWords, type MessageWork } from "./text.ts";
import type { Sender } from "./senders.ts";

export interface MessageHost { rpc<T>(name: string, args: Record<string, unknown>): Promise<T>; senders: Partial<Record<MessageWork["channel"], Sender>>; fetch(url: string, init: RequestInit): Promise<Response>; origin: string; timeoutMs?: number }
export async function sendMessages(h: MessageHost): Promise<{ sent: number; later: number; refused: number }> {
  const count = { sent: 0, later: 0, refused: 0 };
  for (const w of await h.rpc<MessageWork[]>("voiceup_engine_message_work", { p_limit: 20 })) {
    const s = h.senders[w.channel], say = async (result: "sent" | "retry" | "refused", ref: string | null, problem: string | null) => { await h.rpc("voiceup_engine_message_done", { p_message_id: w.messageId, p_result: result, p_provider: s?.id ?? "none", p_ref: ref, p_problem: problem }); count[result === "sent" ? "sent" : result === "retry" ? "later" : "refused"] += 1; };
    if (!s) { await say("refused", null, "no_sender"); continue; }
    const call = s.call(w, messageWords(w, h.origin)); if (!call) { await say("refused", null, "no_approved_text"); continue; }
    let answer: Response;
    try { answer = await h.fetch(call.url, { method: "POST", redirect: "error", headers: { "content-type": "application/json", ...call.headers }, body: JSON.stringify(call.body), signal: AbortSignal.timeout(h.timeoutMs ?? 10000) }); } catch { await say("retry", null, "no_answer"); continue; }
    // Busy or briefly down is worth another try. A clear no will not change, and nothing the company wrote is kept: it may repeat the address.
    if (!answer.ok) { await say([408, 429].includes(answer.status) || answer.status >= 500 ? "retry" : "refused", null, `answer_${answer.status}`); continue; }
    const ref = s.ref(await answer.json().catch(() => undefined)); if (ref) await say("sent", ref, null); else await say("refused", null, "answer_not_understood"); // accepted but unclear: never sent twice
  }
  return count;
}
