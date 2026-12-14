import { foundationAccent, resolveAccentTheme, type AccentTheme } from "../../businessOs/design/theme.ts";
import type { ApplicationType } from "../contracts.ts";
import type { Presentation, PreviewExperience } from "./presentation.ts";

export const palettes = {
  forest: foundationAccent,
  ochre: {
    light: { fill: "#6C4722", hover: "#57381C", pressed: "#412914", onFill: "#FFFFFF" },
    dark: { fill: "#F0C689", hover: "#F8D8A6", pressed: "#E0AD66", onFill: "#2E1D0E" }
  },
  indigo: {
    light: { fill: "#47388C", hover: "#372973", pressed: "#30245C", onFill: "#FFFFFF" },
    dark: { fill: "#C8BBFF", hover: "#DDD3FF", pressed: "#B4A2F2", onFill: "#21143F" }
  },
  harbor: {
    light: { fill: "#175375", hover: "#134461", pressed: "#10374E", onFill: "#FFFFFF" },
    dark: { fill: "#A5DAF7", hover: "#C0E8FC", pressed: "#8BC8EB", onFill: "#102937" }
  }
} satisfies Record<string, AccentTheme>;

const profiles = {
  retail: { layout: "editorial", artwork: "ritual", navigation: ["collection", "about"],
    symbols: ["leaf", "lamp"], palette: "ochre", priority: "showcase" },
  education: { layout: "directory", artwork: "study", navigation: ["lessons", "about"],
    symbols: ["book"], palette: "indigo", priority: "showcase" },
  repair: { layout: "directory", artwork: "workshop", navigation: ["offerings", "about"],
    symbols: ["tool"], palette: "harbor", priority: "booking" },
  hybrid: { layout: "editorial", artwork: "exchange", navigation: ["collection", "about"],
    symbols: ["package", "tool"], palette: "forest", priority: "showcase" },
  team: { layout: "directory", artwork: "team", navigation: ["resources", "about"],
    symbols: ["people"], palette: "harbor", priority: "showcase" },
  general: { layout: "directory", artwork: "workspace", navigation: ["offerings", "about"],
    symbols: ["package"], palette: "forest", priority: "showcase" }
} as const satisfies Record<string, Presentation & {
  symbols: PreviewExperience["catalogue"]["symbols"];
  palette: keyof typeof palettes;
  priority: "showcase" | "booking";
}>;

export type ProfileKey = keyof typeof profiles;
export type PaletteKey = keyof typeof palettes;
export const profileKeys = Object.keys(profiles) as ProfileKey[];
export const paletteKeys = Object.keys(palettes) as PaletteKey[];
export const isProfile = (value: unknown): value is ProfileKey => profileKeys.some((key) => value === key);
export const isPalette = (value: unknown): value is PaletteKey => paletteKeys.some((key) => value === key);

const keywords = {
  repair: ["repair", "repairs", "maintenance", "mechanic", "मरम्मत", "मिस्त्री", "ମରାମତି"],
  education: ["lessons", "tutoring", "school", "education", "classes", "शिक्षा", "पाठ", "ଶିକ୍ଷା", "ପାଠ"]
};
export function recommendProfile(idea: string, type: ApplicationType): ProfileKey {
  const words = new Set(idea.slice(0, 500).normalize("NFC").toLowerCase().match(/[\p{L}\p{M}]+/gu));
  if (!type.offerings.length) return "team";
  if (type.offerings.length > 1) return "hybrid";
  if (keywords.repair.some((word) => words.has(word))) return "repair";
  if (keywords.education.some((word) => words.has(word))) return "education";
  return type.offerings.includes("product") ? "retail" : "general";
}

export function presentBusiness(idea: string, type: ApplicationType, profile?: ProfileKey, theme?: PaletteKey) {
  const selected = profiles[isProfile(profile) ? profile : recommendProfile(idea, type)];
  const { layout, artwork, navigation, symbols, palette, priority } = selected;
  return { presentation: { layout, artwork, navigation }, symbols, priority,
    appearance: resolveAccentTheme(foundationAccent, palettes[isPalette(theme) ? theme : palette]) };
}
