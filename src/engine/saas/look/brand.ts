// A marketplace's look, checked before it reaches the page: only colours, known words and a picture's name.
export interface Brand { color?: string; tagline?: string; paper?: string; accent?: string; type?: "plain" | "serif" | "round"; corners?: "soft" | "square" | "round"; logo?: string }
const hex = /^#[0-9a-f]{6}$/i;
export const brandOk = (b: Record<string, unknown>): boolean => (["color", "paper", "accent"] as const).every((k) => b[k] === undefined || (typeof b[k] === "string" && hex.test(b[k]))) && (b.type === undefined || ["plain", "serif", "round"].includes(b.type as string)) && (b.corners === undefined || ["soft", "square", "round"].includes(b.corners as string)) && (b.logo === undefined || (typeof b.logo === "string" && /^[0-9a-f-]{36}$/.test(b.logo))) && (b.tagline === undefined || typeof b.tagline === "string");
export const brandStyle = (b: Brand): Record<string, string> => ({ "--es-brand": b.color ?? "#14382c", ...(b.paper ? { "--es-paper": b.paper } : {}), ...(b.accent ? { "--es-accent": b.accent } : {}) });
const light = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
export const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export const colourSets: readonly Required<Pick<Brand, "color" | "paper" | "accent">>[] = [
  { color: "#1f4d2b", paper: "#fbf6e9", accent: "#c98a1b" }, { color: "#7a2e12", paper: "#fdf5ee", accent: "#d08a2e" }, { color: "#1d3f6b", paper: "#f5f8fc", accent: "#c2571a" }, { color: "#5a2150", paper: "#fbf4f9", accent: "#b06a12" }, { color: "#14382c", paper: "#ffffff", accent: "#8a6a1f" }];
