/**
 * Geometric glyphs, drawn on whole device pixels so neighbouring cells meet
 * without seams at any device pixel ratio. All coordinates are device pixels.
 */

/** Drawing calls used here; `CanvasRenderingContext2D` satisfies it. */
export type GlyphContext = Pick<
  CanvasRenderingContext2D,
  | "beginPath" | "rect" | "fill" | "moveTo" | "lineTo" | "arcTo" | "closePath" | "stroke"
  | "lineWidth" | "strokeStyle" | "fillStyle" | "globalAlpha" | "lineCap"
>;

// Arm weights for U+2500..U+257F as "up right down left":
// 0 none, 1 light, 2 heavy, 3 double. "...." entries are drawn separately.
const BOX = (
  "0101 0202 1010 2020 .... .... .... .... .... .... .... .... 0110 0210 0120 0220 " +
  "0011 0012 0021 0022 1100 1200 2100 2200 1001 1002 2001 2002 1110 1210 2110 1120 " +
  "2120 2210 1220 2220 1011 1012 2011 1021 2021 2012 1022 2022 0111 0112 0211 0212 " +
  "0121 0122 0221 0222 1101 1102 1201 1202 2101 2102 2201 2202 1111 1112 1211 1212 " +
  "2111 1121 2121 2112 2211 1122 1221 2212 1222 2122 2221 2222 .... .... .... .... " +
  "0303 3030 0310 0130 0330 0013 0031 0033 1300 3100 3300 1003 3001 3003 1310 3130 " +
  "3330 1013 3031 3033 0313 0131 0333 1303 3101 3303 1313 3131 3333 .... .... .... " +
  ".... .... .... .... 0001 1000 0100 0010 0002 2000 0200 0020 0201 1020 0102 2010"
).split(" ");

/** Arm weights [up, right, down, left], or null for dashes, arcs and diagonals. */
export function boxArms(cp: number): [number, number, number, number] | null {
  const entry = BOX[cp - 0x2500];
  if (!entry || entry === "....") return null;
  return [Number(entry[0]), Number(entry[1]), Number(entry[2]), Number(entry[3])];
}

/** Dashes: [segments, heavy, vertical]. */
const DASHES: Readonly<Record<number, readonly [number, boolean, boolean]>> = {
  0x2504: [3, false, false], 0x2505: [3, true, false], 0x2506: [3, false, true], 0x2507: [3, true, true],
  0x2508: [4, false, false], 0x2509: [4, true, false], 0x250a: [4, false, true], 0x250b: [4, true, true],
  0x254c: [2, false, false], 0x254d: [2, true, false], 0x254e: [2, false, true], 0x254f: [2, true, true],
};

// Quadrants for U+2596..U+259F: 1 upper-left, 2 upper-right, 4 lower-left, 8 lower-right.
const QUADRANTS = [4, 8, 1, 13, 9, 7, 11, 2, 6, 14];

export function isGeometricGlyph(cp: number): boolean {
  return (
    (cp >= 0x2500 && cp <= 0x259f) ||
    (cp >= 0x2800 && cp <= 0x28ff) ||
    (cp >= 0xe0b0 && cp <= 0xe0b3)
  );
}

/** Glyphs that act as background fills and must keep their exact colour. */
export function isFillGlyph(cp: number): boolean {
  return (cp >= 0x2580 && cp <= 0x259f) || (cp >= 0xe0b0 && cp <= 0xe0b3);
}

/** Light line thickness for a cell height, in device pixels. */
export function lineThickness(cellHeight: number): number {
  return Math.max(1, Math.round(cellHeight / 16));
}

/** Rectangles as x, y, width, height after each other, relative to the cell. */
type Rects = number[];

const geometry = new Map<number, Map<number, Rects | null>>();

/**
 * The whole-pixel rectangles that make up `cp` in a cell of `w` by `h`, as x, y, width, height after each other.
 * Null when it is not made of solid rectangles: shades, arcs, diagonals, triangles and characters of the font.
 */
export function glyphRects(cp: number, w: number, h: number): readonly number[] | null {
  const size = w * 0x10000 + h;
  let known = geometry.get(size);
  if (known === undefined) {
    // One entry per cell size in use; fonts and pixel ratios that are gone do not stay.
    if (geometry.size >= 8) geometry.clear();
    geometry.set(size, (known = new Map()));
  }
  let rects = known.get(cp);
  if (rects === undefined) known.set(cp, (rects = makeRects(cp, w, h)));
  return rects;
}

function makeRects(cp: number, w: number, h: number): Rects | null {
  if (cp >= 0x2500 && cp <= 0x257f) return boxRects(cp, w, h);
  if (cp >= 0x2580 && cp <= 0x259f) return cp >= 0x2591 && cp <= 0x2593 ? null : blockRects(cp, w, h);
  if (cp >= 0x2800 && cp <= 0x28ff) return brailleRects(cp - 0x2800, w, h);
  return null;
}

/** Part of the colour that a shade character lets through, or 0 for all other characters. */
export function shadeAlpha(cp: number): number {
  return cp >= 0x2591 && cp <= 0x2593 ? (cp - 0x2590) / 4 : 0;
}

/**
 * Draw `cp` into the cell at (x, y). All arguments must be integers. Uses the
 * current `fillStyle`; returns false when the codepoint is not geometric.
 */
export function drawGlyph(
  ctx: GlyphContext,
  cp: number,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  if (!isGeometricGlyph(cp)) return false;
  const shade = shadeAlpha(cp);
  if (shade > 0) {
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * shade;
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.globalAlpha = alpha;
    return true;
  }
  const rects = glyphRects(cp, w, h);
  if (rects === null) {
    if (cp <= 0x257f) drawCurve(ctx, cp, x, y, w, h);
    else drawPowerline(ctx, cp, x, y, w, h);
  } else if (rects.length > 0) {
    // One path, one fill: overlapping arms never blend twice at partial alpha.
    ctx.beginPath();
    for (let i = 0; i < rects.length; i += 4) ctx.rect(x + rects[i]!, y + rects[i + 1]!, rects[i + 2]!, rects[i + 3]!);
    ctx.fill();
  }
  return true;
}

/** Straight box characters and dashes; null for arcs and diagonals. */
function boxRects(cp: number, w: number, h: number): Rects | null {
  const t = lineThickness(h);
  const out: Rects = [];
  const dash = DASHES[cp];
  if (dash) {
    const [count, heavy, vertical] = dash;
    const thick = heavy ? t * 2 : t;
    const across = Math.floor(((vertical ? w : h) - thick) / 2);
    const length = vertical ? h : w;
    const gap = Math.max(1, Math.round((length / count) * 0.3));
    for (let i = 0; i < count; i++) {
      const from = Math.round((i * length) / count) + (gap >> 1);
      const size = Math.max(1, Math.round(((i + 1) * length) / count) - gap + (gap >> 1) - from);
      if (vertical) out.push(across, from, thick, size);
      else out.push(from, across, size, thick);
    }
    return out;
  }
  const arms = boxArms(cp);
  if (!arms) return null;
  const vx = Math.floor((w - t) / 2);
  const hy = Math.floor((h - t) / 2);
  const [up, right, down, left] = arms;
  arm(right, hy, t, up, down, left, vx, w, true, (a, b, c, d) => out.push(a, c, b - a, d));
  arm(left, hy, t, up, down, right, vx, w, false, (a, b, c, d) => out.push(a, c, b - a, d));
  arm(down, vx, t, left, right, up, hy, h, true, (a, b, c, d) => out.push(c, a, d, b - a));
  arm(up, vx, t, left, right, down, hy, h, false, (a, b, c, d) => out.push(c, a, d, b - a));
  return out;
}

/** Arcs and diagonals. */
function drawCurve(ctx: GlyphContext, cp: number, x: number, y: number, w: number, h: number): void {
  const t = lineThickness(h);
  const vx = Math.floor((w - t) / 2);
  const hy = Math.floor((h - t) / 2);
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = t;
  ctx.lineCap = "butt";
  ctx.beginPath();
  if (cp >= 0x2571) {
    if (cp !== 0x2572) {
      ctx.moveTo(x, y + h);
      ctx.lineTo(x + w, y);
    }
    if (cp !== 0x2571) {
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h);
    }
  } else {
    // Arcs ╭ ╮ ╯ ╰, centred on the same pixels as the straight lines.
    const cx = x + vx + t / 2;
    const cy = y + hy + t / 2;
    const toRight = cp === 0x256d || cp === 0x2570;
    const toDown = cp === 0x256d || cp === 0x256e;
    const endX = toRight ? x + w : x;
    const endY = toDown ? y + h : y;
    const radius = Math.min(Math.abs(endX - cx), Math.abs(endY - cy));
    ctx.moveTo(cx, endY);
    ctx.arcTo(cx, cy, endX, cy, radius);
    ctx.lineTo(endX, cy);
  }
  ctx.stroke();
}

/**
 * One arm of a box character, from the junction to the cell edge.
 *
 * `cross` is the light line's offset across the arm, `centre` its offset along
 * the arm. `before`/`after` are the perpendicular arms on the low and high side.
 * `emit(from, to, crossStart, thickness)` receives cell-relative pixels.
 */
function arm(
  weight: number,
  cross: number,
  t: number,
  before: number,
  after: number,
  opposite: number,
  centre: number,
  length: number,
  forward: boolean,
  emit: (from: number, to: number, crossStart: number, thickness: number) => void,
): void {
  if (weight === 0) return;
  // Junction edge, `back` pixels behind the light line's near edge.
  const span = (back: number): [number, number] =>
    forward ? [centre - back, length] : [0, centre + t + back];
  const half = t >> 1;
  const near = -t;

  if (weight === 3) {
    const rail = (inner: number, outer: number): number =>
      inner === 3 ? near : outer === 3 ? t : 0;
    emit(...span(rail(before, after)), cross - t, t);
    emit(...span(rail(after, before)), cross + t, t);
    return;
  }

  let back = 0;
  if (before === 3 && after === 3 && opposite === 0) back = near;
  else if (before === 3 || after === 3) back = t;
  else if (before === 2 || after === 2) back = forward ? half : t - half;
  if (weight === 2) emit(...span(back), cross - half, t * 2);
  else emit(...span(back), cross, t);
}

function blockRects(cp: number, w: number, h: number): Rects {
  const eighthW = (n: number): number => Math.max(1, Math.round((w * n) / 8));
  const eighthH = (n: number): number => Math.max(1, Math.round((h * n) / 8));
  if (cp === 0x2580) return [0, 0, w, eighthH(4)];
  if (cp <= 0x2588) {
    // Lower blocks measure from the top so ▄ starts exactly where ▀ ends.
    const top = cp === 0x2588 ? 0 : Math.min(h - 1, Math.round((h * (0x2588 - cp)) / 8));
    return [0, top, w, h - top];
  }
  if (cp <= 0x258f) return [0, 0, eighthW(0x2590 - cp), h];
  if (cp === 0x2590) return [eighthW(4), 0, w - eighthW(4), h];
  if (cp === 0x2594) return [0, 0, w, eighthH(1)];
  if (cp === 0x2595) return [w - eighthW(1), 0, eighthW(1), h];
  const out: Rects = [];
  const mask = QUADRANTS[cp - 0x2596]!;
  const mx = eighthW(4);
  const my = eighthH(4);
  if (mask & 1) out.push(0, 0, mx, my);
  if (mask & 2) out.push(mx, 0, w - mx, my);
  if (mask & 4) out.push(0, my, mx, h - my);
  if (mask & 8) out.push(mx, my, w - mx, h - my);
  return out;
}

const BRAILLE_DOTS: readonly (readonly [number, number])[] = [
  [0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3],
];

function brailleRects(bits: number, w: number, h: number): Rects {
  const dot = Math.max(1, Math.min(Math.round(w / 5), Math.round(h / 8)));
  const out: Rects = [];
  BRAILLE_DOTS.forEach(([col, row], bit) => {
    if (!(bits & (1 << bit))) return;
    out.push(Math.round(((col * 2 + 1) * w) / 4 - dot / 2), Math.round(((row * 2 + 1) * h) / 8 - dot / 2), dot, dot);
  });
  return out;
}

function drawPowerline(ctx: GlyphContext, cp: number, x: number, y: number, w: number, h: number): void {
  const flat = cp <= 0xe0b1 ? x : x + w;
  const tip = cp <= 0xe0b1 ? x + w : x;
  ctx.beginPath();
  ctx.moveTo(flat, y);
  ctx.lineTo(tip, y + h / 2);
  ctx.lineTo(flat, y + h);
  if (cp === 0xe0b0 || cp === 0xe0b2) {
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = lineThickness(h);
    ctx.stroke();
  }
}
