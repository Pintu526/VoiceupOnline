# Link previews of campaigns (prepared, not switched on)

`sharePreview.js` writes a campaign's title, text and picture into its page for the readers of WhatsApp, Facebook, Telegram and others.
It is tested on this computer. It has **not** run at Vercel or Cloudflare. To switch it on, after the owner's approval of a deployment:

- Vercel: a file `middleware.js` beside `package.json`:
  `import { sharePreview } from "./hosting/sharePreview.js";`
  `export const config = { matcher: ["/c/:path*", "/campaignOS/:path*"] };`
  `export default (request) => sharePreview(request, { backend: process.env.VITE_SUPABASE_URL, key: process.env.VITE_SUPABASE_ANON_KEY, page: () => fetch(new URL("/index.html", request.url)).then((r) => r.text()) });`
- Cloudflare Pages: two files, `functions/c/[slug].js` and `functions/campaignOS/[slug].js`:
  `import { sharePreview } from "../../hosting/sharePreview.js";`
  `export const onRequestGet = async ({ request, env, next }) => (await sharePreview(request, { backend: env.VITE_SUPABASE_URL, key: env.VITE_SUPABASE_ANON_KEY, page: () => env.ASSETS.fetch(new URL("/index.html", request.url)).then((r) => r.text()) })) ?? next();`

Pictures stored inside the campaign (not as an address) cannot be shown by these services. Such a campaign gets its title and text only.
