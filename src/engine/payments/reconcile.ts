// Compares the payment company's statement with Engine's own record. It changes nothing; it only names each difference.
export interface StatementLine { ref: string; kind: "payment" | "refund"; amountMinor: number; currency: string }
export interface OurPayment { paymentRef: string | null; amountMinor: number; currency: string; status: string; refunds: { providerRef: string | null; amountMinor: number; status: string }[] }
export type Difference = { ref: string; problem: "not-in-our-record" | "not-on-statement" | "amount-differs" | "twice-on-statement"; oursMinor: number | null; theirsMinor: number | null };
export function reconcile(statement: readonly StatementLine[], ours: readonly OurPayment[]): { matched: number; differences: Difference[] } {
  const known = new Map<string, { amountMinor: number; currency: string }>();
  for (const p of ours) { if (p.paymentRef && p.status === "succeeded") known.set(`payment:${p.paymentRef}`, p); for (const r of p.refunds) if (r.providerRef && r.status === "succeeded") known.set(`refund:${r.providerRef}`, { amountMinor: r.amountMinor, currency: p.currency }); }
  const seen = new Set<string>(), differences: Difference[] = []; let matched = 0;
  for (const line of statement) {
    const key = `${line.kind}:${line.ref}`, own = known.get(key), add = (problem: Difference["problem"]) => differences.push({ ref: line.ref, problem, oursMinor: own?.amountMinor ?? null, theirsMinor: line.amountMinor });
    if (seen.has(key)) { add("twice-on-statement"); continue; }
    seen.add(key);
    if (!own) add("not-in-our-record"); else if (own.amountMinor !== line.amountMinor || own.currency !== line.currency) add("amount-differs"); else matched += 1;
  }
  for (const [key, own] of known) if (!seen.has(key)) differences.push({ ref: key.slice(key.indexOf(":") + 1), problem: "not-on-statement", oursMinor: own.amountMinor, theirsMinor: null });
  return { matched, differences };
}
