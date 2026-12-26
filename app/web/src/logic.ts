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
