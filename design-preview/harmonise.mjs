// harmonise.mjs FILE…: rewrites literal looks in older style sheets to the shared VoiceUp design values.
// It changes only declarations (shadow, gradient, corner, weight, small type, capitals); selectors and layout stay as they are.
import fs from "node:fs"; import postcss from "postcss";
const num = v => parseFloat(v);
const toRgb = c => { c = c.trim().toLowerCase();
  let m = c.match(/^#([0-9a-f]{3,8})$/); if (m) { let h = m[1]; if (h.length < 6) h = [...h].map(x => x + x).join(""); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1); }
  m = c.match(/^rgba?\(([^)]+)\)$/); if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean); return [num(p[0]), num(p[1]), num(p[2]), p[3] ? (p[3].endsWith("%") ? num(p[3]) / 100 : num(p[3])) : 1]; } return null; };
const VARS = { "--primary": "#1f47c7", "--primary-dark": "#14233b", "--accent": "#0b6650", "--chakra": "#1f47c7", "--india-green": "#0b6650", "--saffron": "#f5b02e", "--panel": "#fff", "--panel-solid": "#fff", "--panel-soft": "#f2f5f8", "--surface": "#fff" };
const lum = ([r, g, b, a]) => a * (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 + (1 - a);
const colours = value => [...value.replace(/var\((--[\w-]+)[^)]*\)/g, (_, n) => VARS[n] ?? "").matchAll(/#[0-9a-f]{3,8}\b|rgba?\([^)]+\)/gi)].map(m => toRgb(m[0])).filter(Boolean);
export function harmonise(css, { from = "x.css" } = {}) {
  const root = postcss.parse(css, { from }); const count = {}; const did = k => { count[k] = (count[k] ?? 0) + 1; };
  root.walkDecls(d => {
    const rule = d.parent, sel = rule.selector ?? "", v = d.value, dark = /data-theme="?dark/.test(sel);
    if (/^(from|to|\d+%)/.test(sel) || d.prop.startsWith("--")) return;
    if (d.prop === "box-shadow" && v !== "none") {
      if (/^inset\b[^,]*$/.test(v) || /var\(--ring\)|focus/.test(v + sel) || /^0 0 0 \d/.test(v)) return;
      d.value = /dialog|modal|popover|menu|palette|toast|drawer|dropdown|floating|sheet|lightbox|suggest/i.test(sel) ? "var(--v-float)" : "none"; did("shadow");
    } else if (/^background(-image)?$/.test(d.prop) && /gradient\(/.test(v)) {
      if (/url\(|repeating-|conic-|skeleton|shimmer/.test(v + sel)) return;
      const bar = /(progress|bar|fill|meter|track)\b[^,]*(>|span|i\b|::|div|$)/i.test(sel);
      const c = colours(v).filter(x => x[3] > 0.45); const l = c.length ? c.reduce((s, x) => s + lum(x), 0) / c.length : 1;
      if (bar && l < 0.8) d.value = "var(--v-brand)"; else if (dark) d.value = "var(--v-surface)"; else d.value = l < 0.5 ? "var(--v-ink)" : l < 0.9 ? "var(--v-mist)" : "var(--v-surface)";
      d.prop = "background"; did("gradient");
    } else if (d.prop === "background" && dark === false && /^rgba?\([^)]+\)$/.test(v)) { return;
    } else if (/^border(-(top|bottom)-(left|right))?-radius$/.test(d.prop)) {
      if (/999|50%|inherit|100%|calc|clamp|min\(|max\(/.test(v)) return; d.value = v.split(/\s+/).map(p => { const n = p.endsWith("rem") ? num(p) * 16 : num(p); if (Number.isNaN(n)) return p; return n === 0 ? "0" : n <= 9 ? "var(--v-r1)" : "var(--v-r2)"; }).join(" "); did("corner");
    } else if (d.prop === "font-weight" && /^\d+$/.test(v)) { const n = num(v); if (n >= 760) d.value = "700"; else if (n > 600) d.value = "600"; if (d.value !== v) did("weight");
    } else if (d.prop === "text-transform" && v === "uppercase") { d.value = "none"; did("capitals");
      rule.walkDecls("letter-spacing", l => { l.value = "normal"; });
    } else if (d.prop === "letter-spacing" && num(v) < 0) { d.value = "-0.01em"; did("spacing");
    } else if (d.prop === "font-size" && /^[\d.]+(rem|px)$/.test(v)) { const px = v.endsWith("rem") ? num(v) * 16 : num(v); if (px >= 9 && px < 13.5) { d.value = "0.84rem"; did("small type"); }
    } else if (d.prop === "backdrop-filter" || d.prop === "-webkit-backdrop-filter") { d.value = "none"; did("blur"); }
  });
  return { css: root.toString(), count };
}
if (process.argv[2]) for (const f of process.argv.slice(2)) { const r = harmonise(fs.readFileSync(f, "utf8"), { from: f }); fs.writeFileSync(f, r.css); console.log(f, JSON.stringify(r.count)); }
