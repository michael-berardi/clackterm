/** Maps run text onto terminal cells. The engine's `cell_count` always wins. */

export interface TextCell {
  text: string;
  /** Columns covered: 1 or 2. */
  width: number;
}

// Unicode East Asian Wide/Fullwidth plus default-emoji ranges, as [first, last] pairs.
const WIDE: readonly number[] = [
  0x1100, 0x115f, 0x231a, 0x231b, 0x2329, 0x232a, 0x23e9, 0x23ec, 0x23f0, 0x23f0, 0x23f3, 0x23f3,
  0x25fd, 0x25fe, 0x2614, 0x2615, 0x2630, 0x2637, 0x2648, 0x2653, 0x267f, 0x267f, 0x268a, 0x268f,
  0x2693, 0x2693, 0x26a1, 0x26a1, 0x26aa, 0x26ab, 0x26bd, 0x26be, 0x26c4, 0x26c5, 0x26ce, 0x26ce,
  0x26d4, 0x26d4, 0x26ea, 0x26ea, 0x26f2, 0x26f3, 0x26f5, 0x26f5, 0x26fa, 0x26fa, 0x26fd, 0x26fd,
  0x2705, 0x2705, 0x270a, 0x270b, 0x2728, 0x2728, 0x274c, 0x274c, 0x274e, 0x274e, 0x2753, 0x2755,
  0x2757, 0x2757, 0x2795, 0x2797, 0x27b0, 0x27b0, 0x27bf, 0x27bf, 0x2b1b, 0x2b1c, 0x2b50, 0x2b50,
  0x2b55, 0x2b55, 0x2e80, 0x303e, 0x3041, 0x4dbf, 0x4e00, 0xa4cf, 0xa960, 0xa97f, 0xac00, 0xd7a3,
  0xf900, 0xfaff, 0xfe10, 0xfe19, 0xfe30, 0xfe6f, 0xff01, 0xff60, 0xffe0, 0xffe6, 0x16fe0, 0x18dff,
  0x1aff0, 0x1b2ff, 0x1f004, 0x1f004, 0x1f0cf, 0x1f0cf, 0x1f18e, 0x1f18e, 0x1f191, 0x1f19a,
  0x1f1e6, 0x1f1ff, 0x1f200, 0x1f265, 0x1f300, 0x1f320, 0x1f32d, 0x1f335, 0x1f337, 0x1f37c,
  0x1f37e, 0x1f393, 0x1f3a0, 0x1f3ca, 0x1f3cf, 0x1f3d3, 0x1f3e0, 0x1f3f0, 0x1f3f4, 0x1f3f4,
  0x1f3f8, 0x1f43e, 0x1f440, 0x1f440, 0x1f442, 0x1f4fc, 0x1f4ff, 0x1f53d, 0x1f54b, 0x1f54e,
  0x1f550, 0x1f567, 0x1f57a, 0x1f57a, 0x1f595, 0x1f596, 0x1f5a4, 0x1f5a4, 0x1f5fb, 0x1f64f,
  0x1f680, 0x1f6c5, 0x1f6cc, 0x1f6cc, 0x1f6d0, 0x1f6d2, 0x1f6d5, 0x1f6d8, 0x1f6dc, 0x1f6df,
  0x1f6eb, 0x1f6ec, 0x1f6f4, 0x1f6fc, 0x1f7e0, 0x1f7eb, 0x1f7f0, 0x1f7f0, 0x1f90c, 0x1f93a,
  0x1f93c, 0x1f945, 0x1f947, 0x1f9ff, 0x1fa70, 0x1faff, 0x20000, 0x3fffd,
];

const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}\u1160-\u11ff]$/u;

/** Widths of the BMP that were asked for, plus 1; 0 is not known yet. */
const seenWidths = new Uint8Array(0x10000);

/** 0 for combining marks and format characters, 2 for wide, else 1. */
export function charWidth(cp: number): 0 | 1 | 2 {
  if (cp < 0x300) return 1;
  if (cp > 0xffff) return findWidth(cp);
  const seen = seenWidths[cp]!;
  if (seen !== 0) return (seen - 1) as 0 | 1 | 2;
  const width = findWidth(cp);
  seenWidths[cp] = width + 1;
  return width;
}

function findWidth(cp: number): 0 | 1 | 2 {
  if (ZERO_WIDTH.test(String.fromCodePoint(cp))) return 0;
  if (cp < 0x1100) return 1;
  let low = 0;
  let high = WIDE.length / 2 - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (cp < WIDE[mid * 2]!) high = mid - 1;
    else if (cp > WIDE[mid * 2 + 1]!) low = mid + 1;
    else return 2;
  }
  return 1;
}

const ZWJ = 0x200d;
const isRegional = (cp: number): boolean => cp >= 0x1f1e6 && cp <= 0x1f1ff;
const isSkinTone = (cp: number): boolean => cp >= 0x1f3fb && cp <= 0x1f3ff;

/** Only characters of one column that never join another: printable ones below U+0300 without the soft hyphen. */
export function isPlainText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x20 || unit >= 0x250 || (unit >= 0x7f && unit < 0xa0) || unit === 0xad) return false;
  }
  return true;
}

/** Split run text into cells whose widths never exceed `cellCount` in total. */
export function splitCells(text: string, cellCount: number): TextCell[] {
  const cells: TextCell[] = [];
  let previous = 0;
  let base = 0;
  for (const char of text) {
    const raw = char.codePointAt(0)!;
    const control = raw < 0x20 || (raw >= 0x7f && raw < 0xa0);
    const cp = control ? 0x20 : raw;
    const last = cells[cells.length - 1];
    const joins =
      last !== undefined &&
      (charWidth(cp) === 0 ||
        previous === ZWJ ||
        (isSkinTone(cp) && charWidth(base) === 2) ||
        (isRegional(cp) && isRegional(previous) && last.text.length === 2));
    if (joins) {
      last.text += char;
      if (cp === 0xfe0f) last.width = 2;
    } else {
      cells.push({ text: control ? " " : char, width: charWidth(cp) || 1 });
      base = cp;
    }
    previous = cp;
  }

  if (cells.length === 1) {
    // A wide grapheme is always its own two-column run; a narrow one in a
    // two-column run is a character plus a trimmed trailing space.
    const only = cells[0]!;
    if (cellCount === 1) only.width = 1;
    else if (cellCount === 2 && base >= 0x1100) only.width = 2;
    return cells;
  }
  let total = 0;
  for (const cell of cells) total += cell.width;
  if (total !== cellCount && cells.length === cellCount) {
    for (const cell of cells) cell.width = 1;
    return cells;
  }
  let used = 0;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!;
    if (used + cell.width > cellCount) {
      if (used >= cellCount) {
        cells.length = i;
        break;
      }
      cell.width = cellCount - used;
    }
    used += cell.width;
  }
  return cells;
}

/** Anything exposing runs; both decoded rows and the surface's rows qualify. */
export interface RunText {
  startCol: number;
  cellCount: number;
  text: string;
}

/**
 * Expand runs to one entry per column. A wide character's second column is
 * `""`; untouched columns are `" "`.
 */
export function rowCells(runs: readonly RunText[], cols: number): string[] {
  const out = new Array<string>(cols).fill(" ");
  for (const run of runs) {
    let col = run.startCol;
    if (run.text.length === run.cellCount && col + run.cellCount <= cols && isPlainText(run.text)) {
      for (let i = 0; i < run.cellCount; i++) out[col + i] = run.text[i]!;
      continue;
    }
    for (const cell of splitCells(run.text, run.cellCount)) {
      if (col >= cols) break;
      out[col] = cell.text;
      if (cell.width === 2 && col + 1 < cols) out[col + 1] = "";
      col += cell.width;
    }
  }
  return out;
}
