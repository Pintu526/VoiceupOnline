// What a browser tab, a search engine, a shared link and a phone's home screen know about a page. Written by the page itself; a search engine
// that does not run pages sees only the shell, so this is not a substitute for pages made on a server.
export interface Meta { title: string; description?: string; address: string; image?: string; color?: string; data?: Record<string, unknown> }
const tag = (selector: string, make: () => HTMLElement) => { const found = document.head.querySelector<HTMLElement>(selector); if (found) return found; const x = make(); x.dataset.engine = ""; document.head.append(x); return x; };
const meta = (key: "name" | "property", name: string, content?: string) => { if (!content) { document.head.querySelector(`meta[${key}="${name}"][data-engine]`)?.remove(); return; } const x = tag(`meta[${key}="${name}"]`, () => { const m = document.createElement("meta"); m.setAttribute(key, name); return m; }); x.setAttribute("content", content); };
const short = (x?: string) => x?.replace(/\s+/g, " ").trim().slice(0, 200);
let last: Meta | undefined;
/** Says it, and gives back the way to say again what was said before. */
export function setMeta(m: Meta): () => void {
  const before = last; last = m;
  document.title = m.title; meta("name", "description", short(m.description)); meta("property", "og:title", m.title); meta("property", "og:description", short(m.description)); meta("property", "og:url", m.address); meta("property", "og:type", "website"); meta("property", "og:image", m.image); meta("name", "theme-color", m.color);
  tag('link[rel="canonical"]', () => { const l = document.createElement("link"); l.setAttribute("rel", "canonical"); return l; }).setAttribute("href", m.address);
  const old = document.head.querySelector("script[data-engine-page]"); if (!m.data) { old?.remove(); return () => before && setMeta(before); } const s = old ?? document.createElement("script"); s.setAttribute("type", "application/ld+json"); s.setAttribute("data-engine-page", ""); s.textContent = JSON.stringify({ "@context": "https://schema.org", ...m.data }).replace(/</g, "\\u003c"); if (!old) document.head.append(s);
  return () => before && setMeta(before);
}
/** One thing for sale in the words search engines agree on. Ratings only when there are some, and nothing that is not on the page. */
export const goodsData = (l: { title: string; description: string; priceMinor: number; currency: string; kind: string; stock: number | null; seller: string; rating: number | null; reviews: number; address: string; image?: string }) => ({ "@type": l.kind === "service" ? "Service" : "Product", name: l.title, ...(l.description ? { description: short(l.description) } : {}), ...(l.image ? { image: l.image } : {}), url: l.address,
  offers: { "@type": "Offer", price: (l.priceMinor / 100).toFixed(2), priceCurrency: l.currency, url: l.address, ...(l.kind === "service" ? {} : { availability: `https://schema.org/${l.stock === 0 ? "OutOfStock" : "InStock"}` }), seller: { "@type": "Organization", name: l.seller } }, ...(l.rating !== null && l.reviews > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: l.rating, reviewCount: l.reviews } } : {}) });
/** The marketplace's own name and mark on the tab and beneath the icon on a phone's home screen. */
export function setApp(a: { name?: string; icon?: string }): void { if (a.name) { meta("name", "apple-mobile-web-app-title", a.name); meta("name", "application-name", a.name); } if (a.icon) document.head.querySelector('link[rel="icon"]')?.setAttribute("href", a.icon); }
