/** Parts of the window that need no page. */

export type Direction = "left" | "right" | "up" | "down";
export interface Box { left: number; right: number; top: number; bottom: number }

/** The nearest box in a direction that shares an edge range with box `from`, or -1. */
export function neighbour(boxes: readonly Box[], from: number, direction: Direction): number {
  const a = boxes[from]!;
  let best = -1;
  let bestScore = Infinity;
  boxes.forEach((b, i) => {
    if (i === from) return;
    const gap = { left: a.left - b.right, right: b.left - a.right, up: a.top - b.bottom, down: b.top - a.bottom }[direction];
    const sideways = direction === "left" || direction === "right";
    const overlap = sideways
      ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      : Math.min(a.right, b.right) - Math.max(a.left, b.left);
    if (gap < -1 || overlap <= 0) return;
    // The nearest; among those as near, the one with the most in common.
    const score = gap * 10000 - overlap;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

/** Paths as a shell reads them back, with a space after each. */
export function quotePaths(paths: readonly string[]): string {
  return paths
    .map((p) => (/^[\w@%+=:,./\u0080-\uffff-]+$/.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`) + " ")
    .join("");
}

/** The colour 0xrrggbb that `top` gives over `under`; `part` is 0 to 1. */
export function blend(top: number, under: number, part: number): number {
  const channel = (shift: number): number =>
    Math.round(((top >> shift) & 255) * part + ((under >> shift) & 255) * (1 - part)) << shift;
  return channel(16) | channel(8) | channel(0);
}

/** WCAG contrast of two colours 0xrrggbb, 1 to 21. */
export function contrast(a: number, b: number): number {
  const luminance = (rgb: number): number => {
    const [r, g, b] = [16, 8, 0].map((shift) => {
      const c = ((rgb >> shift) & 255) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [x, y] = [luminance(a) + 0.05, luminance(b) + 0.05];
  return Math.max(x, y) / Math.min(x, y);
}

const CLEAREST = 72;

/**
 * The opacity in percent a theme starts with: the clearest one at which text still reads over the worst desktop,
 * plain white behind bright text or plain black behind dark text. That is a contrast of 7, or nine tenths of what
 * the theme has when it is opaque if that is less.
 */
export function glassOpacity(background: number, foreground: number): number {
  const worst = contrast(foreground, 0) > contrast(foreground, 0xffffff) ? 0xffffff : 0;
  const enough = Math.min(7, contrast(background, foreground) * 0.9);
  for (let percent = CLEAREST; percent < 100; percent++) {
    if (contrast(blend(background, worst, percent / 100), foreground) >= enough) return percent;
  }
  return 100;
}

/** The opacity the user chose, or null. */
export function savedOpacity(text: string | null): number | null {
  const percent = Number(text || NaN);
  return percent >= 50 && percent <= 100 ? Math.round(percent) : null;
}
