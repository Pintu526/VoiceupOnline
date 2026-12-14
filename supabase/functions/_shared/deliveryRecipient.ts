// Provider-internal login aliases are never personal delivery destinations.
// This guard does not establish contact ownership or account eligibility.
export function isPersonalDeliveryAddress(value: unknown): value is string {
  if (typeof value !== "string" || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) return false;
  const domain = value.slice(value.lastIndexOf("@") + 1).toLowerCase();
  return domain !== "cp1-auth.internal.invalid" && !domain.endsWith(".cp1-auth.internal.invalid");
}
