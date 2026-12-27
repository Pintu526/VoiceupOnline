// The Engine home page. Its one source is public/engine-home, which also opens on its own as a file; here it is placed in
// the Engine shell and given the real console, links and language. It has no access to the signed-in session.
const base = "/engine-home/";
const pageLanguageKey = "voiceup.engine.owner.locale.v1"; // the language chosen anywhere in Engine

interface HomeWindow { ENGINE_CONFIG?: Record<string, unknown> }

function load(tag: "script" | "link", url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const element = document.createElement(tag);
    if (element instanceof HTMLLinkElement) { element.rel = "stylesheet"; element.href = url; } else (element as HTMLScriptElement).src = url;
    element.onload = () => resolve();
    element.onerror = () => reject(new Error(`Engine home could not load ${url}`));
    document.head.append(element);
  });
}

/** Resolves once the page is running; rejects, with the shell untouched, when it cannot be loaded. */
export async function mountEngineHome(): Promise<void> {
  const response = await fetch(`${base}index.html`);
  if (!response.ok) throw new Error(`Engine home answered ${response.status}`);
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  const scripts = [...page.querySelectorAll("script[src]")].map((script) => base + script.getAttribute("src"));
  if (!page.getElementById("stage") || !scripts.length) throw new Error("Engine home is not the expected page");
  await load("link", `${base}style.css`);
  page.querySelectorAll("script").forEach((script) => script.remove());
  (window as HomeWindow).ENGINE_CONFIG = { createUrl: "/engine/apps/business", localeKey: pageLanguageKey, photoBase: `${base}assets/photos/`, audioBase: `${base}assets/audio/`,
    links: { saas: "/engine/apps/business", apps: "/engine/apps", voiceup: "/#products" } };
  document.body.replaceChildren(...[...page.body.childNodes].map((node) => document.importNode(node, true)));
  // In order: each script uses what the one before it defined.
  for (const script of scripts) await load("script", script);
}
