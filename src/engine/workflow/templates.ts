// Ready-made automations for a marketplace, as plain data an owner can copy and change.
import type { Workflow } from "./kernel.ts";
const hour = 60, day = 24 * hour;
export const workflowTemplates: readonly Workflow[] = [
  { schema: "engine.workflow/v1", key: "order-not-accepted", version: 1, name: "Chase an order nobody has accepted", trigger: { type: "event", event: "order.placed" }, start: "first-day", steps: [
    { id: "first-day", type: "wait", minutes: day, next: "still-placed" },
    { id: "still-placed", type: "if", when: { field: "status", is: "=", value: "placed" }, yes: "remind", no: "finished" },
    { id: "remind", type: "do", action: "notify", with: { to: "seller", message: "An order has waited a day. Please accept or cancel it." }, retry: { times: 3, minutes: 10, doubling: true }, next: "second-day" },
    { id: "second-day", type: "wait", minutes: day, next: "still-waiting" },
    { id: "still-waiting", type: "if", when: { field: "status", is: "=", value: "placed" }, yes: "escalate", no: "finished" },
    { id: "escalate", type: "do", action: "create_task", with: { for: "marketplace-owner", title: "Order {orderId} has waited two days" }, next: "finished" },
    { id: "finished", type: "end", result: "done" }] },
  { schema: "engine.workflow/v1", key: "large-order-check", version: 1, name: "Check a large first order", trigger: { type: "event", event: "order.placed" }, start: "large", steps: [
    { id: "large", type: "if", when: { all: [{ field: "amountMinor", is: ">=", value: 5000000 }, { field: "buyerOrders", is: "=", value: 0 }] }, yes: "ask-owner", no: "finished" },
    { id: "ask-owner", type: "ask", who: "marketplace-owner", question: "A new buyer placed a large order. Let it go ahead?", minutes: 12 * hour, yes: "mark", no: "cancel", late: "mark" },
    { id: "mark", type: "do", action: "mark", with: { as: "large" }, next: "finished" },
    { id: "cancel", type: "do", action: "cancel_order", with: { reason: "The marketplace could not confirm this order." }, next: "stopped" },
    { id: "finished", type: "end", result: "done" }, { id: "stopped", type: "end", result: "stopped" }] },
  { schema: "engine.workflow/v1", key: "return-waiting", version: 1, name: "Chase a return request", trigger: { type: "event", event: "return.requested" }, start: "two-days", steps: [
    { id: "two-days", type: "wait", minutes: 2 * day, next: "open" },
    { id: "open", type: "if", when: { field: "status", is: "=", value: "requested" }, yes: "remind", no: "finished" },
    { id: "remind", type: "do", action: "notify", with: { to: "seller", message: "A return request has waited two days." }, next: "finished" },
    { id: "finished", type: "end", result: "done" }] },
  { schema: "engine.workflow/v1", key: "low-stock", version: 1, name: "Warn about low stock", trigger: { type: "event", event: "stock.changed" }, start: "low", steps: [
    { id: "low", type: "if", when: { field: "stock", is: "<=", value: 3 }, yes: "warn", no: "finished" },
    { id: "warn", type: "do", action: "notify", with: { to: "seller", message: "Only {stock} left." }, next: "finished" },
    { id: "finished", type: "end", result: "done" }] },
  { schema: "engine.workflow/v1", key: "request-unanswered", version: 1, name: "Help a buyer whose request has no quotation", trigger: { type: "event", event: "request.posted" }, start: "a-day", steps: [
    { id: "a-day", type: "wait", minutes: day, next: "none" },
    { id: "none", type: "if", when: { all: [{ field: "status", is: "=", value: "open" }, { field: "quotations", is: "=", value: 0 }] }, yes: "task", no: "finished" },
    { id: "task", type: "do", action: "create_task", with: { for: "marketplace-owner", title: "Find a seller for request {requirementId}" }, next: "finished" },
    { id: "finished", type: "end", result: "done" }] }
];
