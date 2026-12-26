/** Theme type (field-compatible with xterm's `ITheme`) and built-in presets. */

import { DEFAULT_PALETTE } from "./protocol.ts";

export interface ClackTermTheme {
  background?: string;
  foreground?: string;
  cursor?: string;
  cursorAccent?: string;
  selectionBackground?: string;
  selectionForeground?: string;
  selectionInactiveBackground?: string;
  scrollbarSliderBackground?: string;
  scrollbarSliderHoverBackground?: string;
  scrollbarSliderActiveBackground?: string;
  overviewRulerBorder?: string;
  black?: string;
  red?: string;
  green?: string;
  yellow?: string;
  blue?: string;
  magenta?: string;
  cyan?: string;
  white?: string;
  brightBlack?: string;
  brightRed?: string;
  brightGreen?: string;
  brightYellow?: string;
  brightBlue?: string;
  brightMagenta?: string;
  brightCyan?: string;
  brightWhite?: string;
  /** Replaces palette entries 16 and up. */
  extendedAnsi?: string[];
}

export const PARETO_DARK: Readonly<ClackTermTheme> = Object.freeze({
  background: "#000000",
  foreground: "#ececf0",
  cursor: "#ffffff",
  cursorAccent: "#000000",
  selectionBackground: "#9f9aaf66",
  black: "#08080a",
  red: "#ff8587",
  green: "#83e6ad",
  yellow: "#e8ca82",
  blue: "#8db7ff",
  magenta: "#d2a9ff",
  cyan: "#8ddde5",
  white: "#e3e3e8",
  brightBlack: "#909098",
  brightRed: "#ffaaa8",
  brightGreen: "#a8f1c5",
  brightYellow: "#f3dfa8",
  brightBlue: "#b3ceff",
  brightMagenta: "#e2c6ff",
  brightCyan: "#b2edf2",
  brightWhite: "#ffffff",
});

export const PARETO_LIGHT: Readonly<ClackTermTheme> = Object.freeze({
  background: "#ffffff",
  foreground: "#18181d",
  cursor: "#111116",
  cursorAccent: "#ffffff",
  selectionBackground: "#315a8538",
  black: "#18181d",
  red: "#a51d28",
  green: "#086735",
  yellow: "#705400",
  blue: "#0057a8",
  magenta: "#70409a",
  cyan: "#006879",
  white: "#4b4b52",
  brightBlack: "#5b5b63",
  brightRed: "#941822",
  brightGreen: "#075d30",
  brightYellow: "#624a00",
  brightBlue: "#004d96",
  brightMagenta: "#623687",
  brightCyan: "#005b6b",
  brightWhite: "#111116",
});

export const GHOST_DARK: Readonly<ClackTermTheme> = Object.freeze({
  background: "#282c34",
  foreground: "#ffffff",
  cursor: "#ffffff",
  cursorAccent: "#282c34",
  selectionBackground: "#ffffff40",
  black: "#1d1f21",
  red: "#cc6666",
  green: "#b5bd68",
  yellow: "#f0c674",
  blue: "#81a2be",
  magenta: "#b294bb",
  cyan: "#8abeb7",
  white: "#c5c8c6",
  brightBlack: "#666666",
  brightRed: "#d54e53",
  brightGreen: "#b9ca4a",
  brightYellow: "#e7c547",
  brightBlue: "#7aa6da",
  brightMagenta: "#c397d8",
  brightCyan: "#70c0b1",
  brightWhite: "#eaeaea",
});

export const SOLARIZED_DARK: Readonly<ClackTermTheme> = Object.freeze({
  background: "#002b36",
  foreground: "#839496",
  cursor: "#839496",
  cursorAccent: "#002b36",
  selectionBackground: "#93a1a140",
  black: "#073642",
  red: "#dc322f",
  green: "#859900",
  yellow: "#b58900",
  blue: "#268bd2",
  magenta: "#d33682",
  cyan: "#2aa198",
  white: "#eee8d5",
  brightBlack: "#586e75",
  brightRed: "#cb4b16",
  brightGreen: "#586e75",
  brightYellow: "#657b83",
  brightBlue: "#839496",
  brightMagenta: "#6c71c4",
  brightCyan: "#93a1a1",
  brightWhite: "#fdf6e3",
});

export const THEMES = {
  "pareto-dark": PARETO_DARK,
  "pareto-light": PARETO_LIGHT,
  "ghost-dark": GHOST_DARK,
  "solarized-dark": SOLARIZED_DARK,
} as const;

export type ThemeName = keyof typeof THEMES;

export interface ParsedColor {
  rgb: number;
  /** 0..1 */
  alpha: number;
}

/** Parse `#rgb[a]`, `#rrggbb[aa]`, `rgb()`, `rgba()` or `transparent`. */
export function parseColor(input: string): ParsedColor | null {
  const value = input.trim().toLowerCase();
  if (value === "transparent") return { rgb: 0, alpha: 0 };
  let hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex) {
    if (hex.length === 3 || hex.length === 4) hex = hex.replace(/./g, "$&$&");
    if (hex.length !== 6 && hex.length !== 8) return null;
    return {
      rgb: parseInt(hex.slice(0, 6), 16),
      alpha: hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1,
    };
  }
  const parts = /^rgba?\(([^)]*)\)$/.exec(value)?.[1]?.split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3 || parts.length > 4) return null;
  const number = (part: string, scale: number): number =>
    part.endsWith("%") ? (parseFloat(part) / 100) * scale : parseFloat(part);
  const clamp = (n: number, max: number): number => Math.min(max, Math.max(0, n));
  const [r, g, b] = parts.map((part) => clamp(Math.round(number(part, 255)), 255));
  const alpha = parts[3] === undefined ? 1 : clamp(number(parts[3], 1), 1);
  if ([r, g, b, alpha].some((n) => Number.isNaN(n))) return null;
  return { rgb: (r! << 16) | (g! << 8) | b!, alpha };
}

const HEX: readonly string[] = Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, "0"));

export function cssColor(rgb: number, alpha = 1): string {
  if (alpha >= 1) return "#" + HEX[(rgb >>> 16) & 0xff]! + HEX[(rgb >>> 8) & 0xff]! + HEX[rgb & 0xff]!;
  return `rgba(${(rgb >>> 16) & 0xff}, ${(rgb >>> 8) & 0xff}, ${rgb & 0xff}, ${alpha})`;
}

const ANSI_KEYS = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow",
  "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const;

export interface ResolvedTheme {
  background: ParsedColor;
  foreground: number;
  cursor: number;
  cursorAccent: number;
  selectionBackground: string;
  selectionInactiveBackground: string;
  selectionForeground: number | null;
  palette: readonly number[];
}

/** Fill in missing fields and parse every colour once. Bad colours throw. */
export function resolveTheme(theme: ClackTermTheme): ResolvedTheme {
  const parse = (key: string, value: string | undefined, fallback: ParsedColor): ParsedColor => {
    if (value === undefined) return fallback;
    const parsed = parseColor(value);
    if (!parsed) throw new Error(`clackterm theme: cannot parse ${key} colour "${value}"`);
    return parsed;
  };
  const opaque = (rgb: number): ParsedColor => ({ rgb, alpha: 1 });
  const background = parse("background", theme.background, opaque(0x000000));
  const foreground = parse("foreground", theme.foreground, opaque(0xffffff)).rgb;
  const palette = [...DEFAULT_PALETTE];
  ANSI_KEYS.forEach((key, i) => {
    palette[i] = parse(key, theme[key], opaque(palette[i]!)).rgb;
  });
  theme.extendedAnsi?.slice(0, 240).forEach((value, i) => {
    palette[16 + i] = parse(`extendedAnsi[${i}]`, value, opaque(0)).rgb;
  });
  const selection = parse("selectionBackground", theme.selectionBackground, {
    rgb: foreground,
    alpha: 0.3,
  });
  const inactive = parse("selectionInactiveBackground", theme.selectionInactiveBackground, selection);
  return {
    background,
    foreground,
    cursor: parse("cursor", theme.cursor, opaque(foreground)).rgb,
    cursorAccent: parse("cursorAccent", theme.cursorAccent, opaque(background.rgb)).rgb,
    selectionBackground: cssColor(selection.rgb, selection.alpha),
    selectionInactiveBackground: cssColor(inactive.rgb, inactive.alpha),
    selectionForeground:
      theme.selectionForeground === undefined
        ? null
        : parse("selectionForeground", theme.selectionForeground, opaque(0)).rgb,
    palette,
  };
}
