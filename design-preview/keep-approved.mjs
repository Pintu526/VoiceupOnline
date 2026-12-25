// Keeps the approved customer campaign page exactly as it was. For every rule of a stylesheet that the shared design changed, the
// earlier values are written straight after it, for pages with approved artwork only ([data-premium-presentation]).
//   node design-preview/keep-approved.mjs BASE_TREE            run again after harmonise.mjs; it replaces its own earlier lines
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";
const postcss = createRequire(path.resolve("node_modules/vite/package.json"))("postcss");
const base = process.argv[2], scope = ":root:has([data-premium-presentation])", mark = "approved page";
const seen = new Set(), names = new Set();
(function read(f) { if (seen.has(f) || !fs.existsSync(f)) return; seen.add(f); const s = fs.readFileSync(f, "utf8");
  for (const m of s.matchAll(/["'`]([^"'`\n]{2,200})["'`]/g)) for (const w of m[1].split(/[\s${}?:]+/)) if (/^[a-z][\w-]+$/.test(w)) names.add(w);
  for (const m of s.matchAll(/from "(\.[^"]+)"/g)) { const at = path.resolve(path.dirname(f), m[1]); for (const e of [".tsx", "/index.tsx"]) if (/components|petition|campaign|pages/i.test(at)) read(at + e); } })(path.resolve("src/pages/PublicCampaignPage.tsx"));
for (const f of ["src/App.tsx", "src/i18n/LanguageSwitcher.tsx", "src/i18n/index.tsx", "src/pages/petition/PetitionLetter.tsx"]) if (fs.existsSync(f)) for (const m of fs.readFileSync(f, "utf8").matchAll(/className="([^"]+)"/g)) for (const w of m[1].split(/\s+/)) names.add(w);
for (const w of ["campaign-page", "campaign-page-with-media"]) names.add(w);
const where = (r) => { let k = ""; for (let p = r.parent; p && p.type !== "root"; p = p.parent) k = `@${p.name} ${p.params}|${k}`; return k; };
const values = (r) => { const m = new Map(); r.each((d) => { if (d.type === "decl") m.set(d.prop, d.value + (d.important ? " !important" : "")); }); return m; };
for (const file of ["src/styles.css", "src/pages/civic-ink.css"]) {
  const before = postcss.parse(fs.readFileSync(path.join(base, file), "utf8")), now = postcss.parse(fs.readFileSync(file, "utf8")); let n = 0;
  now.walkRules((r) => { if (r.selector.includes(scope)) r.remove(); });
  const old = new Map(); const key = (r) => `${where(r)}${r.selector.replace(/\s+/g, " ")}`; before.walkRules((r) => { const k = key(r); (old.get(k) ?? old.set(k, []).get(k)).push(r); });
  const list = []; now.walkRules((r) => { if (!/keyframes/.test(r.parent.name ?? "")) list.push(r); });
  for (const r of list) { const was = old.get(key(r))?.shift(); if (!was) continue;
    const a = values(was), b = values(r), diff = [...a].filter(([p, v]) => b.get(p) !== v), added = [...b.keys()].filter((p) => !a.has(p)); if (!diff.length && !added.length) continue;
    const sel = r.selectors.filter((s) => (s.match(/\.[A-Za-z][\w-]*/g) ?? []).every((c) => names.has(c.slice(1)))); if (!sel.length) continue;
    const rule = postcss.rule({ selector: sel.map((s) => /^(:root|html)\b/.test(s) ? s.replace(/^(:root|html)(\[[^\]]*\])*/, (m) => `${m}:where(:has([data-premium-presentation]))`) : `:where(${scope}) ${s}`).join(",\n") });
    for (const [prop, v] of diff) rule.append({ prop, value: v.replace(" !important", ""), important: v.endsWith("!important") }); for (const prop of added) if (!prop.startsWith("--")) rule.append({ prop, value: "revert-layer" });
    if (rule.nodes?.length) { r.after(rule); n += 1; } }
  fs.writeFileSync(file, now.toString()); console.log(file, n, mark, "rules");
}
