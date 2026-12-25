(function () {
"use strict";
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const C = window.ENGINE_CONFIG, U = window.UI, D = window.DEMO, G = window.SAAS, LANGS = ["en", "hi", "or"], KEY = "voiceup.engine.site.v2";
const store = { get() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }, set(p) { try { localStorage.setItem(KEY, JSON.stringify({ ...this.get(), ...p })); } catch (e) {} } };
const kept = store.get(), shellLang = () => { try { return C.localeKey ? localStorage.getItem(C.localeKey) : null; } catch (e) { return null; } };
const S = { lang: [new URLSearchParams(location.search).get("lang"), shellLang(), kept.lang].find(x => LANGS.includes(x)) || "en", role: 1, desk: [], mk: null, sim: [12, 7999, 200000, 1, 8, 0], cap: 0, app: Math.min(4, Math.max(0, kept.app | 0)), mode: ["1", "2", "3"].includes(kept.mode) ? kept.mode : "auto", ed: 0, touched: 0,
  view: D.apps.map(() => ({ q: "", cat: -1, sub: "", sort: 0, f: {}, guests: "", all: false })), saved: new Set(kept.saved || []), bag: kept.bag || {}, maker: { model: 0, colour: 0, name: "" } };
const L = () => LANGS.indexOf(S.lang), t = (a, v) => { let s = a[L()]; for (const k in v || {}) s = s.replaceAll("{" + k + "}", v[k]); return s; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LOC = { en: "en-IN", hi: "hi-IN", or: "en-IN" }, num = n => Number(n).toLocaleString(LOC[S.lang]), money = n => C.currency + num(n);
const app = () => D.apps[S.app], view = () => S.view[S.app], isShop = () => app().kind === "product";
const img = (id, alt, cls, eager) => `<img class="${cls || ""}" src="${C.photoBase}${id}.webp" alt="${esc(alt || "")}" ${eager ? "" : 'loading="lazy"'}>`;
document.addEventListener("error", e => { if (e.target.tagName === "IMG") e.target.classList.add("gone"); }, true);
const ico = { heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20S4 15 4 9.2A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 8 2.2C20 15 12 20 12 20Z"/></svg>', bag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1 12H6L5 8Zm4 0V7a3 3 0 0 1 6 0v1"/></svg>', list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16H6zM9 9h6M9 13h6M9 17h3"/></svg>', find: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg>', play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/></svg>', x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>' };

/* ---------- editions: 00–08, 08–16, 16–24 in the visitor's local time ---------- */
const due = () => S.mode === "auto" ? VoiceUpAudio.editionFor(new Date()) : +S.mode;
const busy = () => $("#dlg").open || audio.status().voice === "playing" || Date.now() - S.touched < 60000 || /^(INPUT|SELECT)$/.test((document.activeElement || {}).tagName || "");
function tick() { if (due() !== S.ed && !busy()) { S.ed = due(); drawStage(); followMusic(); } }
["pointerdown", "keydown", "wheel", "touchmove"].forEach(n => addEventListener(n, () => { S.touched = Date.now(); }, { passive: true }));
setInterval(tick, 15000);

/* ---------- sound (existing sound kit, unchanged) ---------- */
let voiceApp = null;
const audio = new VoiceUpAudio({ base: C.audioBase, on(k, v) { if (k === "cue") showCue(v); if (k === "error") toast(t(U.audioErr)); drawSound(); } });
const followMusic = () => { if (audio.status().on) audio.playMusic(app().id, S.ed); };
function speak(id) { voiceApp = id; $("#voice").hidden = false; document.body.classList.add("speaking"); fillScript(); audio.speak(id, S.lang); }
function showCue(c) { if (c.text) $("#sub").textContent = c.text; $$("#script p").forEach((p, i) => p.classList.toggle("now", i === c.index)); }
function fillScript() { if (voiceApp) $("#script").innerHTML = window.VOICEUP_CUES[voiceApp][S.lang].map(c => `<p>${esc(c[2])}</p>`).join(""); }
function drawSound() {
  const s = audio.status(), m = $("#musicBtn"); m.setAttribute("aria-pressed", s.on); $("#musicTxt").textContent = t(s.on ? U.musicOn : U.musicOff);
  const p = $("#vPlay"); p.textContent = t(s.voice === "playing" ? U.pause : s.voice === "paused" ? U.resume : U.replay); $("#vAgain").hidden = !(s.voice === "playing" || s.voice === "paused"); $("#vStop").textContent = t(s.voice === "playing" || s.voice === "paused" ? U.stop : U.close);
}
$("#musicBtn").onclick = () => audio.status().on ? audio.stopMusic() : audio.playMusic(app().id, S.ed);
$("#vol").value = audio.volume * 100; $("#vol").oninput = e => audio.setVolume(e.target.value / 100);
$("#introBtn").onclick = () => speak("engine");
$("#vPlay").onclick = () => { const v = audio.status().voice; v === "playing" ? audio.pause() : v === "paused" ? audio.resume() : speak(voiceApp); };
$("#vAgain").onclick = () => speak(voiceApp);
$("#vStop").onclick = () => { audio.stop(); $("#voice").hidden = true; document.body.classList.remove("speaking"); };
$("#vText").onclick = e => { const b = $("#script"); b.hidden = !b.hidden; e.target.setAttribute("aria-expanded", !b.hidden); };

/* ---------- maker ---------- */
const MK = { colours: ["#17553c", "#b3372a", "#2b3f8f", "#6b2c55", "#8a5a12"], sets: [["g1", "g5", "g4"], ["t1", "p1", "n1"], ["c2", "c5", "p2"], ["t6", "n7", "c3"]], look: ["goudhan2", "nursinghub2", "cateringhub2", "teachtoday2"] };
const itemByImg = id => { for (const a of D.apps) for (const i of a.items) if (i.img === id) return i; };
function drawMaker() {
  const m = S.maker; $("#mName").placeholder = t(U.tryDefault);
  $("#mModel").innerHTML = U.models.map((x, i) => `<label><input type="radio" name="mm" value="${i}" ${i === m.model ? "checked" : ""}><span>${t(x)}</span></label>`).join("");
  $("#mColour").innerHTML = MK.colours.map((c, i) => `<label style="--c:${c}"><input type="radio" name="mc" value="${i}" aria-label="${t(U.colours[i])}" ${i === m.colour ? "checked" : ""}><span></span></label>`).join(""); drawShop();
}
function drawShop() {
  const m = S.maker, n = m.name.trim() || t(U.tryDefault), set = MK.sets[m.model];
  $("#shop").style.setProperty("--c", MK.colours[m.colour]);
  $("#shop").innerHTML = `<div class="own">${img(MK.look[m.model], "", "", 1)}<div><small>${t(U.heroYou)}</small><b>${esc(n)}</b></div></div><p class="they">${t(U.heroThey)}</p>
    <div class="fronts">${set.map((id, k) => `<div style="--m:${G.colours[(k * 2 + m.colour) % 8]}"><i></i>${img(id, "", "", 1)}<span>${t(U.heroT[k])}</span></div>`).join("")}<div class="plus"><b>+</b><span>${t(U.heroMore)}</span></div></div>`;
}
$("#maker").onsubmit = e => e.preventDefault();
$("#maker").oninput = e => { const x = e.target; if (x.id === "mName") S.maker.name = x.value; if (x.name === "mm") S.maker.model = +x.value; if (x.name === "mc") S.maker.colour = +x.value; drawShop(); };

/* ---------- demonstrations ---------- */
function drawTabs() {
  $("#tabs").setAttribute("aria-label", t(U.appsLabel));
  $("#tabs").innerHTML = D.apps.map((a, i) => `<button role="tab" id="tab${i}" data-app="${i}" aria-controls="stage" aria-selected="${i === S.app}" tabindex="${i === S.app ? 0 : -1}" class="k-${a.id}"><b>${a.name}</b><small>${t(a.type)}</small></button>`).join("");
  $("#dots").innerHTML = D.apps.map((a, i) => `<button data-app="${i}" aria-label="${a.name}" ${i === S.app ? 'aria-current="true"' : ""}></button>`).join("");
  $("#edSel").innerHTML = `<option value="auto">${t(U.auto)}</option>` + U.edNames.map((n, i) => `<option value="${i + 1}">${i + 1}. ${t(n)}</option>`).join(""); $("#edSel").value = S.mode;
  $("#prev").setAttribute("aria-label", t(U.prev)); $("#next").setAttribute("aria-label", t(U.next));
}
function go(i, focus) { S.app = (i + 5) % 5; store.set({ app: S.app }); drawTabs(); drawRoles(); drawStage(); followMusic(); const b = $("#tab" + S.app); if (focus) b.focus({ preventScroll: true }); const p = $("#tabs"); p.scrollTo({ left: b.offsetLeft - p.offsetLeft - 16, behavior: calm() ? "auto" : "smooth" }); }
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function finder() {
  const a = app(), v = view(); return a.filters.map(f => f === "guests"
    ? `<label class="fl"><span>${t(D.fields.guests)}</span><input id="guests" type="number" inputmode="numeric" min="1" max="2000" value="${esc(v.guests)}" placeholder="50"></label>`
    : `<label class="fl"><span>${t(D.fields[f])}</span><select data-f="${f}"><option value="">${t(U.any)}</option>${D.options[f].map((o, i) => `<option value="${i}" ${v.f[f] === i ? "selected" : ""}>${t(o)}</option>`).join("")}</select></label>`).join("");
}
function drawRoles() {
  $("#roles").setAttribute("aria-label", t(U.rolesLabel)); $("#roles").className = `roles a-${app().id}`;
  $("#roles").innerHTML = U.roles.map((r, i) => `<button type="button" data-role="${i}" aria-pressed="${i === S.role}"><i>${num(i + 1)}</i><span>${t(i === 3 ? G.apps[app().id].who : r)}</span></button>`).join(""); reveal($("#roles [aria-pressed=true]"));
}
const reveal = b => { const p = b.parentElement; p.scrollTo({ left: b.offsetLeft - p.offsetLeft - 40 }); };
function setRole(r, focus) { S.role = r; drawRoles(); drawStage(); if (focus) $("#stage").focus({ preventScroll: true }); }
function drawStage() {
  const a = app(), e = a.editions[S.ed - 1], g = G.apps[a.id], id = a.id + S.ed, buyer = S.role === 4, words = buyer ? [e.h, e.p] : g.ed[S.ed - 1];
  const st = $("#stage"); st.className = `stage a-${a.id} e${S.ed}${buyer ? "" : " seat"}`; st.setAttribute("aria-labelledby", "tab" + S.app);
  st.innerHTML = `<article class="intro" style="--fx:${e.fx || 55}%">${img(id, "", "pic", 1)}<div class="words"><p class="mark">${buyer ? a.name : t(U.saasOf, { x: a.name })}</p><h3>${t(words[0])}</h3><p>${t(words[1])}</p><div class="row"><button class="solid" data-role="${buyer ? 1 : 4}">${t(buyer ? U.openOwner : U.open)}</button><button class="line" id="hearApp">${ico.play}${t(U.hear)}</button></div></div></article>
  ${buyer ? storeHtml(a, e) : `<section class="desk" id="desk" aria-label="${t(U.roles[S.role])}"></section>`}
  <aside class="runs"><p>${t(U.runsOn)}</p><ul>${U.runsAll.map(r => `<li>${t(r)}</li>`).join("")}</ul></aside>`;
  if (buyer) { drawSubs(); drawCards(); drawCounts(); wireSearch(); } else drawDesk();
}
function storeHtml(a, e) {
  const v = view(), m = desk().list.find(x => !x.off) || desk().list[0];
  return `<section class="store" aria-label="${a.name}">
    <div class="shead"><p class="mark">${esc(m.name)}</p><div class="sbtn"><button id="savedBtn" aria-label="${t(U.saved)}">${ico.heart}<span>${t(U.saved)}</span><b id="nSaved"></b></button><button id="bagBtn" aria-label="${t(isShop() ? U.cart : U.requests)}">${isShop() ? ico.bag : ico.list}<span>${t(isShop() ? U.cart : U.requests)}</span><b id="nBag"></b></button></div></div>
    <div class="search"><div class="q" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-owns="hits">${ico.find}<input id="q" type="search" autocomplete="off" aria-controls="hits" aria-autocomplete="list" aria-label="${esc(t(a.search))}" placeholder="${esc(t(a.search))}" value="${esc(v.q)}"><ul id="hits" role="listbox" hidden></ul></div>${finder()}</div>
    <div class="cats" role="group" aria-label="${t(U.cats)}">${[U.all, ...a.cats].map((c, i) => `<button data-cat="${i - 1}" aria-pressed="${v.cat === i - 1}">${t(c)}</button>`).join("")}</div>
    <div class="cats subs" id="subs" role="group" aria-label="${t(U.subs)}"></div>
    <div class="lh"><h4>${t(e.shelf)}</h4><span id="count" role="status"></span><label class="fl s"><span>${t(U.sort)}</span><select id="sort">${U.sorts.map((s, i) => `<option value="${i}" ${v.sort === i ? "selected" : ""}>${t(s)}</option>`).join("")}</select></label></div>
    <div class="cards" id="cards"></div><button class="line more" id="more" hidden></button>
  </section>`;
}
function drawSubs() { const a = app(), v = view(), b = $("#subs"); if (v.cat < 0) { b.innerHTML = ""; b.hidden = true; return; } const s = a.items.map((x, i) => [x, i]).filter(([x]) => x.cats.includes(v.cat)); b.hidden = false; b.innerHTML = s.map(([x, i]) => `<button data-sub="${i}" aria-pressed="${v.sub === i}">${t(x.sub)}</button>`).join(""); }
function matches(x, i, v) {
  if (v.cat >= 0 && !x.cats.includes(v.cat)) return false; if (v.sub !== "" && v.sub !== i) return false;
  for (const f in v.f) if (v.f[f] !== undefined && !(x.a[f] || []).includes(v.f[f])) return false;
  if (v.guests && x.g && (+v.guests < x.g[0] || +v.guests > x.g[1])) return false;
  const q = v.q.trim().toLowerCase(); if (!q) return true;
  const hay = [...x.n, ...x.sub, ...x.d, ...x.cats.flatMap(c => app().cats[c])].join(" ").toLowerCase(); return q.split(/\s+/).every(w => hay.includes(w));
}
const list = () => { const a = app(), v = view(), o = a.editions[S.ed - 1].order; let r = o.map(i => [a.items[i], i]).filter(([x, i]) => matches(x, i, v)); if (v.sort === 1) r.sort((p, q) => p[0].price - q[0].price); if (v.sort === 2) r.sort((p, q) => q[0].price - p[0].price); if (v.sort === 3) r.sort((p, q) => t(p[0].n).localeCompare(t(q[0].n), S.lang)); return r; };
const price = x => { const u = D.per[app().unit]; return `<span class="pr"><b>${money(x.price)}</b>${t(u) ? " " + t(u) : ""}</span>`; };
function drawCards() {
  const v = view(), a = app(); let r = list(); const cut = S.ed === 2 ? 8 : S.ed === 1 ? 6 : 5, plain = !v.q && v.cat < 0 && !v.guests && !v.sort && Object.values(v.f).every(x => x === undefined), hide = plain && !v.all && r.length > cut;
  $("#more").hidden = !hide; $("#more").textContent = t(U.showAll, { n: num(r.length) }); if (hide) r = r.slice(0, cut); $("#count").textContent = t(U.results, { n: num(r.length) });
  $("#cards").innerHTML = r.length ? r.map(([x, i], k) => { const id = a.id + ":" + i, s = S.saved.has(id); return `<article class="card" data-i="${i}">${img(x.img, t(x.n), "", 1)}<div class="ct"><p class="sb">${t(x.sub)}</p><h5><button class="open" data-item="${i}">${t(x.n)}</button></h5><p class="ds">${t(x.d)}</p>${price(x)}</div><button class="hrt" data-save="${i}" aria-pressed="${s}" aria-label="${esc(t(s ? U.unsave : U.save, { x: t(x.n) }))}">${ico.heart}</button></article>`; }).join("")
    : `<div class="nil"><p>${t(U.none)}</p><button class="line" id="clear">${t(U.clear)}</button></div>`;
}
const bag = () => S.bag[app().id] || (S.bag[app().id] = []);
function drawCounts() { const n = [...S.saved].filter(x => x.startsWith(app().id + ":")).length, b = bag().reduce((p, x) => p + (isShop() ? x.qty : 1), 0); $("#nSaved").textContent = n ? num(n) : ""; $("#nBag").textContent = b ? num(b) : ""; }
const keep = () => store.set({ saved: [...S.saved], bag: S.bag });

/* autocomplete */
function wireSearch() {
  const q = $("#q"), h = $("#hits"), box = q.closest(".q"); let at = -1;
  const shut = () => { h.hidden = true; box.setAttribute("aria-expanded", "false"); q.removeAttribute("aria-activedescendant"); at = -1; };
  const show = () => { const w = q.value.trim().toLowerCase(); if (!w) return shut(); const seen = new Set(), o = []; app().items.forEach(x => [x.n, x.sub].forEach(z => { const s = t(z); if (z.join(" ").toLowerCase().includes(w) && !seen.has(s)) { seen.add(s); o.push(s); } })); if (!o.length) return shut(); h.innerHTML = o.slice(0, 6).map((s, i) => `<li role="option" id="h${i}" aria-selected="false">${esc(s)}</li>`).join(""); h.hidden = false; box.setAttribute("aria-expanded", "true"); at = -1; };
  const pick = s => { q.value = s; view().q = s; shut(); drawCards(); };
  q.oninput = () => { view().q = q.value; show(); drawCards(); };
  q.onkeydown = e => { const o = $$("li", h); if (e.key === "Escape" && !h.hidden) { e.preventDefault(); shut(); } if (h.hidden) return; if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : -1) + o.length) % o.length; o.forEach((l, i) => l.setAttribute("aria-selected", i === at)); q.setAttribute("aria-activedescendant", "h" + at); } if (e.key === "Enter" && at >= 0) { e.preventDefault(); pick(o[at].textContent); } };
  h.onpointerdown = e => { const l = e.target.closest("li"); if (l) { e.preventDefault(); pick(l.textContent); } }; q.onblur = shut;
}

/* ---------- dialogs ---------- */
const dlg = $("#dlg"); let from = null;
function openDlg(html, cls) { if (!dlg.open) from = document.activeElement; dlg.className = `${cls} a-${app().id}`; $("#dlgBody").innerHTML = `<button class="x" data-close aria-label="${t(U.close)}">${ico.x}</button>${html}`; if (!dlg.open) dlg.showModal(); }
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener("close", () => { const sel = from && from.id ? "#" + from.id : from && from.dataset && from.dataset.item ? `[data-item="${from.dataset.item}"]` : null; const b = from && from.isConnected ? from : sel && $(sel); if (b) b.focus({ preventScroll: true }); });
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
function openItem(i) {
  const a = app(), x = a.items[i], rows = a.filters.filter(f => x.a[f]).map(f => `<div><dt>${t(D.fields[f])}</dt><dd>${x.a[f].map(k => t(D.options[f][k])).join(", ")}</dd></div>`).join("");
  const form = isShop() ? `<div class="step"><span id="ql">${t(U.qty)}</span><button type="button" data-q="-1" aria-label="${t(U.less)}">−</button><output id="qty" aria-labelledby="ql">1</output><button type="button" data-q="1" aria-label="${t(U.more)}">+</button></div>`
    : `<div class="two"><label class="fl"><span>${t(U.date)}</span><input type="date" id="dDate" min="${today()}"></label><label class="fl"><span>${t(U.time)}</span><select id="dTime">${U.times.map((z, k) => `<option value="${k}">${t(z)}</option>`).join("")}</select></label>${x.g ? `<label class="fl"><span>${t(D.fields.guests)}</span><input type="number" id="dGuests" min="${x.g[0]}" max="${x.g[1]}" value="${Math.min(x.g[1], Math.max(x.g[0], +view().guests || x.g[0]))}"></label>` : ""}</div><p class="err" id="dErr" role="alert"></p>`;
  openDlg(`<div class="det">${img(x.img, t(x.n), "", 1)}<div><p class="sb">${t(x.sub)}</p><h2 id="dlgH">${t(x.n)}</h2><p>${t(x.d)}</p>${price(x)}<dl>${rows}${x.g ? `<div><dt>${t(D.fields.guests)}</dt><dd>${t(U.guestRange, { a: num(x.g[0]), b: num(x.g[1]) })}</dd></div>` : ""}</dl><form id="addForm" data-i="${i}" novalidate>${form}<button class="solid">${t(isShop() ? U.addCart : U.addReq)}</button></form><p class="fine">${t(U.sampleNote)}${a.id === "nursinghub" || a.id === "panditonline" || a.id === "teachtoday" ? " " + t(U.verify) : ""}</p></div></div>`, "wide");
}
function openBag(done) {
  const a = app(), b = bag(), shop = isShop(); let sum = 0;
  const li = b.map((r, k) => { const x = a.items[r.i], n = shop ? r.qty : x.g ? r.guests : 1; sum += x.price * n; const when = shop ? "" : `<small>${new Date(r.date + "T12:00").toLocaleDateString(S.lang === "or" ? "or-IN" : LOC[S.lang], { day: "numeric", month: "long", year: "numeric" })}, ${t(U.times[r.time])}${r.guests ? `, ${num(r.guests)} ${t(D.fields.guests).toLowerCase()}` : ""}</small>`; return `<li>${img(x.img, "", "", 1)}<div><b>${t(x.n)}</b>${when}<span>${money(x.price * n)}</span></div>${shop ? `<div class="step"><button data-bq="${k},-1" aria-label="${t(U.less)}: ${esc(t(x.n))}">−</button><output>${num(r.qty)}</output><button data-bq="${k},1" aria-label="${t(U.more)}: ${esc(t(x.n))}">+</button></div>` : ""}<button class="tx" data-rm="${k}">${t(U.remove)}</button></li>`; }).join("");
  openDlg(`<h2 id="dlgH">${t(shop ? U.cart : U.requests)}</h2>${done ? `<p class="done" role="status">${t(U.ended)}</p>` : b.length ? `<ul class="bag">${li}</ul><p class="sum"><span>${t(U.total)}</span><b>${money(sum)}</b></p><button class="solid" id="finish">${t(U.endCart)}</button><p class="fine">${t(U.sampleNote)}</p>` : `<p>${t(shop ? U.emptyCart : U.emptyReq)}</p>`}`, "side");
}
function openSaved() { const a = app(), r = a.items.map((x, i) => [x, i]).filter(([, i]) => S.saved.has(a.id + ":" + i)); openDlg(`<h2 id="dlgH">${t(U.saved)}</h2>${r.length ? `<ul class="bag">${r.map(([x, i]) => `<li>${img(x.img, "", "", 1)}<div><b>${t(x.n)}</b><span>${money(x.price)}</span></div><button class="tx" data-view="${i}">${t(U.details)}</button></li>`).join("")}</ul>` : `<p>${t(U.emptySaved)}</p>`}`, "side"); }
function openCreate() { if (C.createUrl) { location.href = C.createUrl; return; } openDlg(`<h2 id="dlgH">${t(U.createH)}</h2><ol class="steps">${U.createSteps.map(s => `<li>${t(s)}</li>`).join("")}</ol><p class="fine">${t(U.qualify)}</p><p class="note">${t(U.createNote)}</p>`, "small"); }
let tt; function toast(s) { const b = $("#toast"); b.textContent = s; b.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => b.classList.remove("on"), 3200); }

/* ---------- events ---------- */
document.addEventListener("click", e => {
  const b = e.target.closest("button, .card"); if (!b) return; const d = b.dataset, v = view();
  if (d.create !== undefined) openCreate(); if (d.close !== undefined) dlg.close(); if (d.app) go(+d.app);
  if (b.id === "prev") go(S.app - 1); if (b.id === "next") go(S.app + 1);
  if (d.role) { setRole(+d.role, !b.closest("#roles")); if (b.closest("#roles")) $(`#roles [data-role="${d.role}"]`).focus({ preventScroll: true }); return; }
  if (d.mk) { desk().open = +d.mk; setRole(2, true); return; } if (d.off) { const m = desk().list[+d.off]; m.off = !m.off; desk().msg = null; drawDesk(); $(`[data-off="${d.off}"]`).focus({ preventScroll: true }); return; }
  if (d.reset !== undefined) { S.desk[S.app] = null; drawDesk(); $("#addMk [name=name]").focus({ preventScroll: true }); } if (d.ok) { desk().done[d.ok] = 1; drawDesk(); $("#desk").tabIndex = -1; $("#desk").focus({ preventScroll: true }); }
  if (d.mkb !== undefined) { S.mk.step--; drawDesk(); } if (d.cap) { S.cap = +d.cap; drawCaps(); $("#cap" + S.cap).focus({ preventScroll: true }); }
  if (b.id === "hearApp") speak(app().id);
  if (d.cat) { v.cat = +d.cat; v.sub = ""; $$("[data-cat]").forEach(x => x.setAttribute("aria-pressed", +x.dataset.cat === v.cat)); drawSubs(); drawCards(); }
  if (d.sub) { v.sub = v.sub === +d.sub ? "" : +d.sub; $$("[data-sub]").forEach(x => x.setAttribute("aria-pressed", +x.dataset.sub === v.sub)); drawCards(); }
  if (d.save) { const k = app().id + ":" + d.save, on = !S.saved.has(k), x = app().items[+d.save]; on ? S.saved.add(k) : S.saved.delete(k); b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", t(on ? U.unsave : U.save, { x: t(x.n) })); keep(); drawCounts(); return; }
  if (d.item) openItem(+d.item); else if (b.classList.contains("card")) { from = $("[data-item]", b); openItem(+d.i); }
  if (d.view) openItem(+d.view);
  if (b.id === "more") { v.all = true; drawCards(); }
  if (b.id === "clear") { S.view[S.app] = { q: "", cat: -1, sub: "", sort: 0, f: {}, guests: "" }; drawStage(); $("#q").focus({ preventScroll: true }); }
  if (b.id === "savedBtn") openSaved(); if (b.id === "bagBtn") openBag(); if (b.id === "finish") { S.bag[app().id] = []; keep(); drawCounts(); openBag(true); }
  if (d.q) { const o = $("#qty"); o.value = Math.min(20, Math.max(1, +o.value + +d.q)); }
  if (d.bq) { const [k, n] = d.bq.split(",").map(Number), r = bag()[k]; r.qty = Math.min(20, r.qty + n); if (r.qty < 1) bag().splice(k, 1); keep(); drawCounts(); openBag(); const z = $(`[data-bq="${k},${n}"]`); z && z.focus(); }
  if (d.rm) { bag().splice(+d.rm, 1); keep(); drawCounts(); openBag(); $("[data-close]").focus(); }
});
document.addEventListener("submit", e => {
  if (e.target.id === "addMk") { e.preventDefault(); return addMarket(e.target); }
  if (e.target.id === "mkForm") { e.preventDefault(); S.mk.step++; drawDesk(); const f = $("#mkForm input:not([readonly])"); if (f) f.focus({ preventScroll: true }); return; }
  if (e.target.id === "quote") { e.preventDefault(); const d = desk(), v = e.target.p.value.replace(/[,\s]/g, ""); d.badq = !/^[1-9]\d{0,7}$/.test(v); d.sent = d.badq ? null : +v; drawDesk(); $("#quote input").focus({ preventScroll: true }); return; }
  if (e.target.id !== "addForm") return; e.preventDefault(); const i = +e.target.dataset.i, x = app().items[i];
  if (isShop()) { const n = +$("#qty").value, r = bag().find(z => z.i === i); r ? r.qty = Math.min(20, r.qty + n) : bag().push({ i, qty: n }); }
  else { const dt = $("#dDate").value; if (!dt || dt < today()) { $("#dErr").textContent = t(U.needDate); $("#dDate").focus(); return; } const g = $("#dGuests"); if (g && !g.checkValidity()) { $("#dErr").textContent = t(U.guestRange, { a: num(x.g[0]), b: num(x.g[1]) }); g.focus(); return; } bag().push({ i, date: dt, time: +$("#dTime").value, guests: g ? +g.value : 0 }); }
  keep(); drawCounts(); dlg.close(); toast(t(U.added, { x: t(x.n) }));
});
document.addEventListener("change", e => { const x = e.target, v = view(); if (x.dataset.f) { v.f[x.dataset.f] = x.value === "" ? undefined : +x.value; drawCards(); } if (x.id === "sort") { v.sort = +x.value; drawCards(); } if (x.id === "edSel") { S.mode = x.value; store.set({ mode: S.mode }); S.ed = due(); drawStage(); followMusic(); } if (x.id === "lang") setLang(x.value); if (x.id === "pickM") { desk().open = +x.value; drawDesk(); $("#pickM").focus({ preventScroll: true }); } });
document.addEventListener("input", e => {
  const z = e.target; if (z.dataset.sim) { S.sim[+z.dataset.sim] = Math.max(0, +z.value || 0); simOut(); }
  if (z.id === "mkName") S.mk.name = z.value; if (z.dataset.mc) S.mk.caps[+z.dataset.mc] = z.checked ? 1 : 0; if (z.id === "mkPrice") { S.mk.price = +z.value; $("#mkP").textContent = money(S.mk.price); } if (z.id === "mkSellers") { S.mk.sellers = +z.value; $("#mkS").textContent = num(S.mk.sellers); } if (e.target.id === "guests") { view().guests = e.target.value; drawCards(); } });
$("#tabs").onkeydown = e => { const k = { ArrowRight: S.app + 1, ArrowLeft: S.app - 1, Home: 0, End: 4 }[e.key]; if (k !== undefined) { e.preventDefault(); go(k, true); } };
let sx = 0, sy = 0, ok = false; const stg = $("#stage");
stg.addEventListener("touchstart", e => { ok = !e.target.closest("input,select,.cats,.cards,.search,.map"); sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
stg.addEventListener("touchend", e => { if (!ok) return; const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) go(S.app + (dx < 0 ? 1 : -1)); }, { passive: true });

/* ---------- the SaaS desks: sample data in this page only ---------- */
const fresh = i => { const g = G.apps[D.apps[i].id]; return { list: g.tenants.map(([name, area, cats, plan], k) => ({ name, area, cats, plan, colour: G.colours[k], excl: false, off: false })), open: 0, done: {}, sent: null, prices: {}, form: null, msg: null }; };
const desk = () => S.desk[S.app] || (S.desk[S.app] = fresh(S.app));
const region = id => G.map.find(m => m[0] === id), regionName = id => region(id)[4 + L()];
const areaText = a => a[0] === "WW" ? t(U.world) : a[0] === "IN" ? t(U.india) : a.map(regionName).join(", ");
const catText = c => c.length ? c.map(i => t(app().cats[i])).join(", ") : t(U.everything);
const planName = p => t(G.plans[p].n), seatText = p => G.plans[p].sellers ? t(U.seats, { n: num(G.plans[p].sellers) }) : t(U.noLimit);
/* The server's rule: an exclusive right may not overlap any other right in the same business. */
const areaMeets = (a, b) => a[0] === "WW" || b[0] === "WW" || a[0] === "IN" || b[0] === "IN" || a.some(x => b.includes(x)), catMeets = (a, b) => !a.length || !b.length || a.some(x => b.includes(x));
const clash = m => desk().list.find(o => o !== m && (o.excl || m.excl) && areaMeets(o.area, m.area) && catMeets(o.cats, m.cats));
const holds = (m, id) => !m.off && (m.area[0] === "WW" || m.area[0] === "IN" || m.area.includes(id));
function mapSvg() {
  const l = desk().list, text = l.map(m => `${m.name}: ${areaText(m.area)}`).join(". ");
  return `<svg class="map" viewBox="-2 -2 364 324" role="img" aria-label="${esc(t(U.mapAlt, { x: text }))}">${G.map.map(([id, code, x, y]) => { const h = l.filter(m => holds(m, id)), w = 36 / (h.length || 1); return `<g transform="translate(${x * 40} ${y * 40})"><title>${esc(regionName(id))}${h.length ? ": " + esc(h.map(m => m.name).join(", ")) : ""}</title><rect class="z" width="36" height="36" rx="6"/>${h.length ? `<clipPath id="z${code}"><rect width="36" height="36" rx="6"/></clipPath><g clip-path="url(#z${code})">${h.map((m, k) => `<rect x="${k * w}" width="${w + .3}" height="36" fill="${m.colour}"/>`).join("")}</g>` : ""}<text x="18" y="23" class="${h.length ? "on" : ""}">${code}</text></g>`; }).join("")}</svg>`;
}
function drawDesk() { const f = [deskCreate, deskOwner, deskMarket, deskSeller][S.role]; $("#desk").innerHTML = f(); }
const fact = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
function deskOwner() {
  const a = app(), d = desk(), on = d.list.filter(m => !m.off), g = G.apps[a.id], f = d.form || (d.form = { name: "", area: "maharashtra", cat: "", plan: 1, excl: false });
  return `<header class="dh"><h4 class="mark">${t(U.saasOf, { x: a.name })}</h4><dl class="facts">${fact(t(U.licensed), num(d.list.length))}${fact(t(U.contracted), money(on.reduce((n, m) => n + G.plans[m.plan].price, 0)))}</dl></header>
  <div class="two-up"><ul class="mk">${d.list.map((m, i) => `<li class="${m.off ? "off" : ""}${d.msg && d.msg.at === i ? " new" : ""}" style="--m:${m.colour}"><div><b>${esc(m.name)}</b>${m.excl ? `<em>${t(U.excl)}</em>` : ""}${m.off ? `<em>${t(U.pausedT)}</em>` : ""}<span>${esc(areaText(m.area))}</span><span>${esc(catText(m.cats))}</span><small>${planName(m.plan)}, ${money(G.plans[m.plan].price)} ${t(U.perMonth)}</small></div><div class="acts"><button class="tx" data-mk="${i}" aria-label="${t(U.openT)}: ${esc(m.name)}">${t(U.openT)}</button><button class="tx" data-off="${i}" aria-label="${t(m.off ? U.resumeT : U.pauseT)}: ${esc(m.name)}">${t(m.off ? U.resumeT : U.pauseT)}</button></div></li>`).join("")}</ul>
  <figure class="terr"><figcaption>${t(U.mapH)}</figcaption>${mapSvg()}<p class="fine">${t(U.mapNote)}</p></figure></div>
  <form class="add" id="addMk" novalidate><h5>${t(U.addH)}</h5><div class="ff"><label class="fl"><span>${t(U.addName)}</span><input name="name" maxlength="32" autocomplete="off" value="${esc(f.name)}"></label>
    <label class="fl"><span>${t(U.addWhere)}</span><select name="area"><option value="WW" ${f.area === "WW" ? "selected" : ""}>${t(U.world)}</option><option value="IN" ${f.area === "IN" ? "selected" : ""}>${t(U.india)}</option>${G.map.map(m => [m[0], m[4 + L()]]).sort((x, y) => x[1].localeCompare(y[1], S.lang)).map(([id, n]) => `<option value="${id}" ${f.area === id ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <label class="fl"><span>${t(g.line)}</span><select name="cat"><option value="">${t(U.everything)}</option>${a.cats.map((c, i) => `<option value="${i}" ${f.cat === String(i) ? "selected" : ""}>${t(c)}</option>`).join("")}</select></label>
    <label class="fl"><span>${t(U.addPlan)}</span><select name="plan">${G.plans.map((p, i) => `<option value="${i}" ${+f.plan === i ? "selected" : ""}>${t(p.n)}, ${money(p.price)}</option>`).join("")}</select></label></div>
    <label class="ck"><input type="checkbox" name="excl" ${f.excl ? "checked" : ""}><span>${t(U.addExcl)}</span></label><div class="row"><button class="solid">${t(U.addDo)}</button><button type="button" class="tx" data-reset>${t(U.reset)}</button></div><p class="say2 ${d.msg && d.msg.bad ? "bad" : ""}" role="status">${d.msg ? esc(d.msg.text) : ""}</p></form>`;
}
function addMarket(form) {
  const d = desk(), v = new FormData(form), f = d.form = { name: String(v.get("name")).trim(), area: v.get("area"), cat: v.get("cat"), plan: +v.get("plan"), excl: v.has("excl") };
  const m = { name: f.name, area: [f.area], cats: f.cat === "" ? [] : [+f.cat], plan: f.plan, colour: G.colours[d.list.length], excl: f.excl, off: false }, hit = clash(m);
  if (!f.name) d.msg = { bad: 1, text: t(U.needName) }; else if (d.list.length >= 8) d.msg = { bad: 1, text: t(U.addFull) }; else if (hit) d.msg = { bad: 1, text: t(U.addClash, { x: hit.name }) };
  else { d.list.push(m); d.open = d.list.length - 1; d.msg = { at: d.open, text: t(U.addDone, { x: f.name }) }; d.form = null; }
  const bad = d.msg.bad; drawDesk(); if (bad) $(f.name ? "#addMk .solid" : "#addMk [name=name]").focus(); else $("#addMk [name=name]").focus({ preventScroll: true });
}
const picker = () => { const d = desk(); return `<label class="fl pickm"><span>${t(U.whichM)}</span><select id="pickM">${d.list.map((m, i) => `<option value="${i}" ${i === d.open ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>`; };
const mine = m => app().items.map((x, i) => [x, i]).filter(([x]) => !m.cats.length || x.cats.some(c => m.cats.includes(c)));
function deskMarket() {
  const d = desk(), m = d.list[d.open], a = app(), it = mine(m), wait = it.slice(0, 2), k = d.open + ":";
  return `<header class="dh" style="--m:${m.colour}"><div class="mh"><i></i><div><h4 class="mark">${esc(m.name)}</h4><small>${t(U.licFrom, { x: t(U.saasOf, { x: a.name }) })}</small></div></div>${picker()}</header>
  ${m.off ? `<p class="say2 bad">${t(U.pausedNote)}</p>` : ""}<dl class="facts wide">${fact(t(U.mayTrade), esc(areaText(m.area)))}${fact(t(U.mayOffer), esc(catText(m.cats)))}${fact(t(G.apps[a.id].who), seatText(m.plan))}</dl>
  <h5>${t(U.waiting)}</h5><ul class="ln">${wait.map(([x, i]) => { const ok = d.done[k + i]; return `<li>${img(x.img, "", "", 1)}<div><b>${t(x.n)}</b><small>${t(D.options.seller[i % 3])}, ${price(x)}</small></div>${ok ? `<em>${t(U.approved)}</em>` : `<button class="line sm" data-ok="${k + i}" ${m.off ? "disabled" : ""} aria-label="${t(U.approve)}: ${esc(t(x.n))}">${t(U.approve)}</button>`}</li>`; }).join("")}</ul>
  <h5>${t(U.sampleOrders)}</h5><ul class="ln">${it.slice(0, 3).map(([x], i) => `<li>${img(x.img, "", "", 1)}<div><b>${t(x.n)}</b><small>${money(x.price * (x.g ? x.g[0] : 1))}</small></div><em>${t(U.oStates[i])}</em></li>`).join("")}</ul><p class="fine">${t(U.ownTeam)}</p>`;
}
function deskSeller() {
  const d = desk(), m = d.list[d.open], g = G.apps[app().id], it = mine(m).slice(0, 3), k = d.open + ":s";
  return `<header class="dh" style="--m:${m.colour}"><div class="mh"><i></i><div><h4 class="mark">${t(D.options.seller[0])}</h4><small>${t(U.myItems, { x: esc(m.name) })}</small></div></div>${picker()}</header>
  ${m.off ? `<p class="say2 bad">${t(U.pausedNote)}</p>` : ""}<ul class="ln">${it.map(([x]) => `<li>${img(x.img, "", "", 1)}<div><b>${t(x.n)}</b><small>${price(x)}</small></div><em>${t(U.live)}</em></li>`).join("")}</ul>
  <form class="ask" id="quote" novalidate><h5>${t(U.needH)}</h5><p class="big">${t(g.need)}</p><div class="row"><label class="fl"><span>${t(U.quote)} (${C.currency})</span><input name="p" inputmode="numeric" maxlength="8" value="${esc(d.sent || "")}"></label><button class="solid" ${m.off ? "disabled" : ""}>${t(U.sendQ)}</button></div><p class="say2 ${d.badq ? "bad" : ""}" role="status">${d.badq ? t(U.badQ) : d.sent ? t(U.sentQ, { x: money(d.sent) }) : ""}</p></form>
  <h5>${t(U.myOrders)}</h5><ul class="ln">${it.slice(0, 1).map(([x]) => `<li>${img(x.img, "", "", 1)}<div><b>${t(x.n)}</b><small>${money(x.price * (x.g ? x.g[0] : 1))}</small></div>${d.done[k] ? `<em>${t(U.oStates[1])}</em>` : `<button class="line sm" data-ok="${k}" ${m.off ? "disabled" : ""}>${t(U.accept)}</button>`}</li>`).join("")}</ul>`;
}
function deskCreate() {
  const a = app(), m = S.mk && S.mk.app === a.id ? S.mk : (S.mk = { app: a.id, step: 0, name: t(U.saasOf, { x: a.name }), caps: [1, 1, 1], price: 7999, sellers: 100 }), last = m.step === 3;
  const body = [`<label class="fl"><span>${t(U.mkIdea)}</span><input value="${esc(t(U.ideas[S.app]))}" readonly></label><label class="fl"><span>${t(U.mkName)}</span><input id="mkName" maxlength="32" value="${esc(m.name)}"></label>`,
    `<div class="cks">${U.mkCaps.map((c, i) => `<label class="ck"><input type="checkbox" data-mc="${i}" ${m.caps[i] ? "checked" : ""}><span>${t(c)}</span></label>`).join("")}</div>`,
    `<label class="fl"><span>${t(U.mkPrice)}: <b id="mkP">${money(m.price)}</b></span><input type="range" id="mkPrice" min="999" max="49999" step="1000" value="${m.price}"></label><label class="fl"><span>${t(U.mkSellers)}: <b id="mkS">${num(m.sellers)}</b></span><input type="range" id="mkSellers" min="10" max="500" step="10" value="${m.sellers}"></label>`,
    `<p class="big">${t(U.mkDone, { x: esc(m.name.trim() || t(U.tryDefault)) })}</p><ul class="tick">${U.mkCaps.filter((c, i) => m.caps[i]).map(c => `<li>${t(c)}</li>`).join("")}<li>${t(U.mkPrice)}: ${money(m.price)}</li><li>${t(U.mkSellers)}: ${num(m.sellers)}</li></ul>`][m.step];
  return `<ol class="stp">${U.mkSteps.map((s, i) => `<li ${i === m.step ? 'aria-current="step"' : ""} class="${i < m.step ? "past" : ""}"><i>${num(i + 1)}</i>${t(s)}</li>`).join("")}</ol><form id="mkForm" class="mkf"><h4 class="mark">${t(U.mkSteps[m.step])}</h4>${body}<div class="row">${m.step ? `<button type="button" class="line" data-mkb>${t(U.backS)}</button>` : ""}${last ? `<button type="button" class="solid" data-role="1">${t(U.mkSee)}</button><button type="button" class="line" data-create>${t(U.mkReal)}</button>` : `<button class="solid">${t(U.nextS)}</button>`}</div><p class="fine">${t(U.mkNote)}</p></form>`;
}

/* ---------- revenue arithmetic ---------- */
const simSpec = [[1, 200, 1], [500, 50000, 500], [0, 5000000, 50000], [0, 10, .5], [0, 25, .5]];
function drawSim() {
  $("#simIn").innerHTML = U.simIn.map((x, i) => i < 5 ? `<label><span>${t(x)}<b id="sv${i}"></b></span><input type="range" data-sim="${i}" min="${simSpec[i][0]}" max="${simSpec[i][1]}" step="${simSpec[i][2]}" value="${S.sim[i]}"></label>` : `<label><span>${t(x)} (${C.currency})</span><input type="number" data-sim="5" min="0" max="10000000" inputmode="numeric" value="${S.sim[5] || ""}" placeholder="0"><small>${t(U.simEngine)}</small></label>`).join(""); simOut();
}
function simOut() {
  const [n, p, o, y, w, e] = S.sim, show = [num(n), money(p), money(o), num(y) + "%", num(w) + "%"]; show.forEach((v, i) => { const b = $("#sv" + i); b.textContent = v; b.closest("label").querySelector("input").setAttribute("aria-valuetext", v); });
  const lic = n * p, com = Math.round(n * o * y / 100), own = Math.round(o * w / 100), pays = p + Math.round(o * y / 100), sell = o - own, m = x => x < 0 ? "−" + money(-x) : money(x);
  $("#simOut").innerHTML = `<div class="you"><h3>${t(U.simYou)}</h3><strong>${m(lic + com)}</strong><p>${t(U.simYouL, { a: money(lic), b: money(com) })}</p>${e ? `<p>${t(U.simAfter, { x: m(lic + com - e) })}</p>` : ""}</div>${[[U.simOwner, own - pays, t(U.simOwnerL, { a: money(own), b: money(pays) })], [U.simSell, sell, t(U.simSellL)], [U.simEng, e || null, t(e ? U.simEngL : U.simEngine)]].map(([h, v, x]) => `<div><h3>${t(h)}</h3><strong>${v === null ? "–" : m(v)}</strong><p>${x}</p></div>`).join("")}`;
}
/* ---------- capabilities ---------- */
function drawCaps() {
  $("#capTabs").innerHTML = U.caps.map((c, i) => `<button role="tab" id="cap${i}" data-cap="${i}" aria-controls="capBody" aria-selected="${i === S.cap}" tabindex="${i === S.cap ? 0 : -1}">${t(c[0])}</button>`).join("");
  $("#capBody").setAttribute("aria-labelledby", "cap" + S.cap); $("#capBody").innerHTML = `<ul>${U.caps[S.cap][1].map(([x, st]) => `<li class="st${st}"><b>${t(x)}</b><span>${t(U.st[st])}</span></li>`).join("")}</ul>`;
}
$("#capTabs").onkeydown = e => { const n = U.caps.length, k = { ArrowRight: S.cap + 1, ArrowLeft: S.cap - 1, Home: 0, End: n - 1 }[e.key]; if (k !== undefined) { e.preventDefault(); S.cap = (k + n) % n; drawCaps(); $("#cap" + S.cap).focus(); } };

/* ---------- language ---------- */
function drawAll() {
  document.documentElement.lang = S.lang; document.title = t(U.title); $("#lang").value = S.lang; $("#lang").setAttribute("aria-label", t(U.langLabel)); $("#vol").setAttribute("aria-label", t(U.volume));
  $$("[data-t]").forEach(n => { n.textContent = t(U[n.dataset.t]); });
  $("#gains").innerHTML = U.gains.map(g => `<div><h2>${t(g[0])}</h2><p>${t(g[1])}</p></div>`).join("");
  $$("[data-link]").forEach(n => { const u = (C.links || {})[n.dataset.link]; n.hidden = !u; if (u) n.href = u; });
  drawMaker(); drawTabs(); drawRoles(); drawStage(); drawSim(); drawCaps(); drawSound();
}
function setLang(l) { S.lang = l; store.set({ lang: l }); try { if (C.localeKey) localStorage.setItem(C.localeKey, l); } catch (e) {} S.mk = null; S.desk.forEach(d => { if (d) d.msg = null; }); const s = audio.status().voice; if (dlg.open) dlg.close(); drawAll(); if (s === "playing") speak(voiceApp); else if (!$("#voice").hidden) { audio.stop(); $("#sub").textContent = window.VOICEUP_CUES[voiceApp][l][0][2]; fillScript(); } }
S.ed = due(); drawAll(); reveal($("#tab" + S.app)); window.engineSite = { S, audio, tick, due, desk };
})();
