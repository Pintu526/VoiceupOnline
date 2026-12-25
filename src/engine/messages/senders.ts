// How a message would be handed to a company that delivers it. NOTHING HERE IS CONNECTED: there is no key, no server function is deployed and
// nothing was ever sent. It belongs on a server because it handles keys. Shapes: email as Business OS already sends it (Resend); WhatsApp from
// Meta's Cloud API pages and SMS from MSG91's flow page, read on 25 December 2026. SMS and WhatsApp only carry texts approved beforehand.
import type { MessageWords, MessageWork } from "./text.ts";
import { at } from "../platform/read.ts";

export interface SenderCall { url: string; headers: Record<string, string>; body: unknown }
export interface Sender { id: string; channel: MessageWork["channel"]; simulated: boolean; /** Undefined when this message cannot go this way, such as without an approved text. */ call(w: MessageWork, x: MessageWords): SenderCall | undefined; ref(body: unknown): string | undefined }
const text = (v: unknown) => typeof v === "string" && v.trim() && v.length <= 200 ? v : undefined, esc = (x: string) => x.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const emailSender = (o: { key: string; from: string }): Sender => ({
  id: "resend", channel: "email", simulated: false, ref: (b) => text(at(b, "id")),
  // The same key for every try, so a repeated request is not a second email.
  call: (w, x) => ({ url: "https://api.resend.com/emails", headers: { authorization: `Bearer ${o.key}`, "idempotency-key": `engine-${w.messageId}` }, body: { from: o.from, to: [w.address], subject: x.subject, text: [...x.lines, x.link, x.stop].filter(Boolean).join("\n\n"), html: `<div lang="${w.language}">${x.lines.map((l, i) => i === x.lines.length - 1 && x.link ? `<p><a href="${esc(x.link)}">${esc(l)}</a></p>` : `<p>${esc(l)}</p>`).join("")}${x.stop && `<p><small>${esc(x.stop)}</small></p>`}</div>` } })
});
export const whatsappSender = (o: { token: string; phoneId: string; version: string }): Sender => ({
  id: "whatsapp-cloud", channel: "whatsapp", simulated: false, ref: (b) => { const m = at(b, "messages"); return Array.isArray(m) ? text(at(m[0], "id")) : undefined; },
  call: (w, x) => w.template ? { url: `https://graph.facebook.com/${o.version}/${o.phoneId}/messages`, headers: { authorization: `Bearer ${o.token}` }, body: { messaging_product: "whatsapp", recipient_type: "individual", to: w.address, type: "template", template: { name: w.template, language: { code: w.language }, components: [{ type: "body", parameters: x.values.map((v) => ({ type: "text", text: v })) }] } } } : undefined
});
export const smsSender = (o: { key: string; sender: string }): Sender => ({
  id: "msg91", channel: "sms", simulated: false, ref: (b) => at(b, "type") === "success" ? text(at(b, "message")) ?? text(at(b, "request_id")) : undefined,
  call: (w, x) => w.template ? { url: "https://control.msg91.com/api/v5/flow", headers: { authkey: o.key }, body: { template_id: w.template, sender: o.sender, short_url: "0", recipients: [{ mobiles: w.address.replace(/^\+/, ""), ...Object.fromEntries(x.values.map((v, i) => [`VAR${i + 1}`, v])) }] } } : undefined
});
/** A pretend company for tests and for one computer: keeps what it was given, sends nothing, and says so. */
export function practiceSender(channel: MessageWork["channel"], kept: { to: string; text: string; at: string }[] = []): Sender & { kept: typeof kept; fetch(url: string, init: RequestInit): Promise<Response> } {
  return { id: `practice-${channel}`, channel, simulated: true, kept, ref: (b) => text(at(b, "id")), call: (w, x) => ({ url: `https://messages.practice.invalid/${channel}`, headers: {}, body: { id: `practice_${w.messageId}`, to: w.address, text: [...x.lines, x.link].filter(Boolean).join("\n") } }),
    async fetch(url, init) { if (!url.startsWith("https://messages.practice.invalid/")) throw new Error("the practice sender answers only its own address"); const b = JSON.parse(String(init.body)) as { id: string; to: string; text: string }; kept.unshift({ to: b.to, text: b.text, at: new Date().toISOString() }); kept.splice(50); return new Response(JSON.stringify({ id: b.id })); } };
}
