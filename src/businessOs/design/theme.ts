export const colorModes = ["light", "dark"] as const;
export type ColorMode = typeof colorModes[number];
export type ThemePreference = ColorMode | "system";

export interface AccentPalette {
  fill: string;
  hover: string;
  pressed: string;
  onFill: string;
}

export type AccentTheme = Readonly<Record<ColorMode, Readonly<AccentPalette>>>;

export const surfaces = {
  light: ["#F5F8F6", "#FFFFFF", "#EAF1ED"],
  dark: ["#101914", "#18251E", "#213129"]
} as const;

export const foundationAccent: AccentTheme = {
  light: { fill: "#166347", hover: "#0C4E35", pressed: "#093B29", onFill: "#FFFFFF" },
  dark: { fill: "#8EE3B7", hover: "#A6EDC7", pressed: "#6CCB9C", onFill: "#09271A" }
};

const hex = /^#[0-9a-fA-F]{6}$/;
const states = ["fill", "hover", "pressed"] as const;

function luminance(color: string): number {
  return [1, 3, 5].reduce((total, start, index) => {
    const fraction = parseInt(color.slice(start, start + 2), 16) / 255;
    const linear = fraction <= 0.04045 ? fraction / 12.92 : ((fraction + 0.055) / 1.055) ** 2.4;
    return total + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
}

export function contrastRatio(a: string, b: string): number {
  const aa = luminance(a);
  const bb = luminance(b);
  return (Math.max(aa, bb) + 0.05) / (Math.min(aa, bb) + 0.05);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object"
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

export function validateAccentTheme(input: unknown): AccentTheme | undefined {
  if (!record(input) || Object.keys(input).length !== 2) return undefined;
  const result = {} as Record<ColorMode, AccentPalette>;
  for (const mode of colorModes) {
    const palette = Object.getOwnPropertyDescriptor(input, mode)?.value as unknown;
    if (!record(palette) || Object.keys(palette).length !== 4) return undefined;
    const color = {} as AccentPalette;
    for (const field of [...states, "onFill"] as const) {
      const value = Object.getOwnPropertyDescriptor(palette, field)?.value as unknown;
      if (typeof value !== "string" || !hex.test(value)) return undefined;
      color[field] = value;
    }
    if (states.some((state) => contrastRatio(color[state], color.onFill) < 4.5
      || surfaces[mode].some((surface) => contrastRatio(color[state], surface) < (state === "fill" ? 4.5 : 3)))) {
      return undefined;
    }
    result[mode] = color;
  }
  return result;
}

export function resolveAccentTheme(
  parent: AccentTheme,
  ...overrides: readonly unknown[]
): { theme: AccentTheme; invalidOverrides: number[] } {
  let theme = parent;
  const invalidOverrides: number[] = [];
  overrides.forEach((override, index) => {
    if (override === undefined) return;
    const accepted = validateAccentTheme(override);
    if (accepted) theme = accepted;
    else invalidOverrides.push(index);
  });
  return { theme, invalidOverrides };
}

export function resolveColorMode(preference: ThemePreference, darkSystem: boolean): ColorMode {
  return preference === "system" ? (darkSystem ? "dark" : "light") : preference;
}
