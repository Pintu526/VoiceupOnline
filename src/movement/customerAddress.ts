/** VoiceUp's own addresses keep the VoiceUp homepage. Every other address belongs to a customer and shows that customer's campaigns. */
const own = /^(?:localhost|127\.0\.0\.1|\[?::1\]?|voiceup\.live|.+\.vercel\.app|.+\.pages\.dev)$/;

/** The customer's address without "www", or nothing on VoiceUp's own addresses. "example.org.localhost" stands for example.org on this
 *  computer, so a customer's homepage can be looked at before the address is connected. */
export function portalDomain(hostname: string): string {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, ""), local = host.replace(/\.localhost$/, "");
  const domain = local.replace(/^www\./, "");
  return own.test(domain) || !domain.includes(".") || !/^[a-z0-9.-]{4,253}$/.test(domain) ? "" : domain;
}
