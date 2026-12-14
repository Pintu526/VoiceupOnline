export const commercialModels = ["per_signup", "pay_per_use", "subscription", "prepaid", "sponsored", "free", "negotiated"] as const;
export type CommercialModel = typeof commercialModels[number];
// Administrative price configuration only; never a debit or a wallet balance.
export function configuredMoneyMinor(value: string): number | null {
  const text = value.trim();
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$/.test(text)) return null;
  const [whole, fractional = ""] = text.split(".");
  const minor = BigInt(whole) * 100n + BigInt(fractional.padEnd(2, "0"));
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}
