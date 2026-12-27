// The title, text and picture of a campaign link in WhatsApp, Facebook, Telegram and the like. These services read the page without
// running it, so the host has to write them into the page. Only their readers get this version: a person always gets the ordinary page,
// and if anything here fails, everybody does.
const readers = /whatsapp|facebookexternalhit|facebot|twitterbot|telegrambot|linkedinbot|slackbot|discordbot|pinterest|skypeuripreview|redditbot/i;
export const isShareReader = (agent) => readers.test(agent ?? "");
export const sharedSlug = (pathname) => { try { return /^\/(?:c|campaignos)\/([^/]{1,200})\/?$/i.exec(decodeURIComponent(pathname))?.[1] ?? ""; } catch { return ""; } };

const safe = (value) => String(value ?? "").replace(/\s+/g, " ").trim().replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const short = (value, most) => { const t = String(value ?? "").replace(/\s+/g, " ").trim(); return [...t].length > most ? `${[...t].slice(0, most - 1).join("")}…` : t; };

/** The page with the campaign's own words. Everything else of the page stays as it is. */
export function withSharePreview(html, campaign, address) {
  const title = short(campaign.title, 120), text = short(campaign.description || campaign.socialShareText || campaign.appealContent, 280);
  const picture = /^https:\/\/|^\/(?!\/)/.test(campaign.heroImage ?? "") ? new URL(campaign.heroImage, address).href : "";
  const url = new URL(address); url.search = ""; url.hash = "";
  const tags = [["property", "og:type", "article"], ["property", "og:title", title], ["property", "og:description", text], ["property", "og:url", url.href],
    ...(picture ? [["property", "og:image", picture]] : []), ["name", "twitter:card", picture ? "summary_large_image" : "summary"], ["name", "description", text]]
    .map(([kind, name, content]) => `<meta ${kind}="${name}" content="${safe(content)}" />`).join("");
  return html.replace(/<meta\s+name="description"[^>]*>/i, "").replace(/<title>[^<]*<\/title>/i, "").replace(/<head>/i, () => `<head><title>${safe(title)}</title>${tags}`);
}

/** Answers a reader of links, or nothing: then the host goes on as usual. */
export async function sharePreview(request, { backend, key, page }) {
  const url = new URL(request.url), slug = sharedSlug(url.pathname);
  if (!slug || !backend || !key || !isShareReader(request.headers.get("user-agent"))) return undefined;
  try {
    const answer = await fetch(`${backend}/functions/v1/voiceup-public-campaign`, { method: "POST", headers: { "content-type": "application/json", apikey: key, authorization: `Bearer ${key}` }, body: JSON.stringify({ slug }), signal: AbortSignal.timeout(4000) });
    const campaign = (await answer.json())?.campaign?.campaign;
    if (campaign?.status !== "Published") return undefined;
    return new Response(withSharePreview(await page(), campaign, request.url), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" } });
  } catch { return undefined; }
}
