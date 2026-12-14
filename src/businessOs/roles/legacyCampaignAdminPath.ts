export function legacyCampaignAdminPath(input: string): string | null {
  const slug = input.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug) || slug === "reset-password") return null;
  return `/admin/${slug}`;
}
