/** CTRM v1 binary frame decoder (little-endian) and colour helpers. */

export const PROTOCOL_VERSION = 1;
export const HEADER_SIZE = 36;
/** `cursorRow` value meaning "scrolled out of view". */
export const CURSOR_HIDDEN_ROW = 0xffff;

export const FRAME_FLAGS = {
  FULL_SNAPSHOT: 0x01,
  ALT_SCREEN: 0x02,
  CURSOR_VISIBLE: 0x04,
  FOLLOW_BOTTOM: 0x08,
  BRACKETED_PASTE: 0x10,
  APP_CURSOR_KEYS: 0x20,
  FOCUS_EVENTS: 0x40,
  REVERSE_VIDEO: 0x80,
} as const;

export const MOUSE_MODE = {
  OFF: 0,
  X10: 1,
  NORMAL: 2,
  BUTTON_EVENT: 3,
  ANY_EVENT: 4,
  TRACKING_MASK: 0x0f,
  SGR: 0x10,
  UTF8: 0x20,
  ALT_SCROLL: 0x40,
} as const;

export const EXTRA_FLAGS = {
  HAS_TITLE: 0x01,
  BELL: 0x02,
  SYNC_FLUSH: 0x04,
  KITTY_KEYBOARD: 0x08,
} as const;

export const ROW_FLAGS = { WRAPPED: 0x01, EMPTY_ROW: 0x02 } as const;

export const ATTRS = {
  BOLD: 0x0001,
  DIM: 0x0002,
  ITALIC: 0x0004,
  UNDERLINE: 0x0008,
  BLINK: 0x0010,
  INVERSE: 0x0020,
  HIDDEN: 0x0040,
  STRIKETHROUGH: 0x0080,
  DOUBLE_UNDERLINE: 0x0100,
  CURLY_UNDERLINE: 0x0200,
  HAS_HYPERLINK: 0x0400,
} as const;

export const CURSOR_STYLE = {
  BLOCK_BLINK: 0,
  BLOCK_STEADY: 1,
  UNDERLINE_BLINK: 2,
  UNDERLINE_STEADY: 3,
  BAR_BLINK: 4,
  BAR_STEADY: 5,
} as const;

export interface DecodedRun {
  startCol: number;
  cellCount: number;
  /** Packed colour, see `unpackColor`. */
  fg: number;
  bg: number;
  attrs: number;
  text: string;
}

export interface DecodedRow {
  row: number;
  /** This row continues the previous one (soft wrap). */
  wrapped: boolean;
  runs: DecodedRun[];
}

export interface DecodedFrame {
  version: number;
  frameFlags: number;
  extraFlags: number;
  mouseMode: number;
  cursorStyle: number;
  cols: number;
  rows: number;
  cursorCol: number;
  cursorRow: number;
  scrollbackLen: number;
  viewportOffset: number;
  seq: number;
  sessionId: string;
  /** Present only when the frame carries a title (which may be empty). */
  title: string | null;
  dirtyRows: DecodedRow[];

  fullSnapshot: boolean;
  altScreen: boolean;
  cursorVisible: boolean;
  followBottom: boolean;
  bracketedPaste: boolean;
  appCursorKeys: boolean;
  focusEvents: boolean;
  reverseVideo: boolean;
  bell: boolean;
  kittyKeyboard: boolean;
}

export class FrameDecodeError extends Error {
  override name = "FrameDecodeError";
}

const UTF8 = new TextDecoder("utf-8", { ignoreBOM: true });

const ASCII: readonly string[] = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));

/** Text of `bytes[from..to]`. Short runs are read here: calling TextDecoder costs more than they do. */
function readUtf8(bytes: Uint8Array, from: number, to: number): string {
  if (to - from === 1 && bytes[from]! < 0x80) return ASCII[bytes[from]!]!;
  if (to - from > 24) return UTF8.decode(bytes.subarray(from, to));
  let text = "";
  for (let i = from; i < to; ) {
    const a = bytes[i]!;
    if (a < 0x80) {
      text += ASCII[a]!;
      i++;
      continue;
    }
    const b = i + 1 < to ? bytes[i + 1]! : 0;
    if (a >= 0xc2 && a < 0xe0 && (b & 0xc0) === 0x80) {
      text += String.fromCharCode(((a & 0x1f) << 6) | (b & 0x3f));
      i += 2;
      continue;
    }
    const c = i + 2 < to ? bytes[i + 2]! : 0;
    const unit = ((a & 0x0f) << 12) | ((b & 0x3f) << 6) | (c & 0x3f);
    if ((a & 0xf0) !== 0xe0 || (b & 0xc0) !== 0x80 || (c & 0xc0) !== 0x80 || unit < 0x800 || (unit & 0xf800) === 0xd800) {
      // Four bytes, or not valid.
      return UTF8.decode(bytes.subarray(from, to));
    }
    text += String.fromCharCode(unit);
    i += 3;
  }
  return text;
}

/** Decode one CTRM v1 frame. Throws `FrameDecodeError` on malformed input. */
export function decodeFrame(buf: ArrayBuffer | Uint8Array): DecodedFrame {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const size = bytes.byteLength;
  if (size < HEADER_SIZE) {
    throw new FrameDecodeError(`CTRM frame too short: ${size} bytes, header needs ${HEADER_SIZE}`);
  }
  if (bytes[0] !== 0x43 || bytes[1] !== 0x54 || bytes[2] !== 0x52 || bytes[3] !== 0x4d) {
    throw new FrameDecodeError("bad CTRM magic");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, size);
  const version = bytes[4]!;
  if (version !== PROTOCOL_VERSION) {
    throw new FrameDecodeError(`unsupported CTRM version ${version}`);
  }

  let pos = HEADER_SIZE;
  const need = (count: number, what: string): void => {
    if (pos + count > size) {
      throw new FrameDecodeError(
        `truncated CTRM frame: ${what} needs ${count} bytes at offset ${pos}, ${size - pos} left`,
      );
    }
  };
  const readText = (length: number, what: string): string => {
    if (length === 0) return "";
    need(length, what);
    const start = pos;
    pos += length;
    return readUtf8(bytes, start, pos);
  };

  const flags = bytes[5]!;
  const cols = view.getUint16(8, true);
  const rows = view.getUint16(10, true);
  const dirtyRowCount = view.getUint16(28, true);
  const sessionIdLen = view.getUint16(30, true);
  const titleLen = view.getUint16(32, true);
  const extra = view.getUint16(34, true);

  const sessionId = readText(sessionIdLen, "session_id");
  const titleText = readText(titleLen, "title");
  const title = titleLen > 0 || (extra & EXTRA_FLAGS.HAS_TITLE) !== 0 ? titleText : null;

  const dirtyRows: DecodedRow[] = [];
  for (let r = 0; r < dirtyRowCount; r++) {
    need(5, "row header");
    const row = bytes[pos]! | (bytes[pos + 1]! << 8);
    const rowFlags = bytes[pos + 2]!;
    const runCount = bytes[pos + 3]! | (bytes[pos + 4]! << 8);
    pos += 5;
    if (row >= rows) throw new FrameDecodeError(`row index ${row} outside ${rows} rows`);
    const runs: DecodedRun[] = [];
    for (let i = 0; i < runCount; i++) {
      if (pos + 16 > size) need(16, "run header");
      const startCol = bytes[pos]! | (bytes[pos + 1]! << 8);
      const cellCount = bytes[pos + 2]! | (bytes[pos + 3]! << 8);
      const fg = (bytes[pos + 4]! | (bytes[pos + 5]! << 8) | (bytes[pos + 6]! << 16) | (bytes[pos + 7]! << 24)) >>> 0;
      const bg = (bytes[pos + 8]! | (bytes[pos + 9]! << 8) | (bytes[pos + 10]! << 16) | (bytes[pos + 11]! << 24)) >>> 0;
      const attrs = bytes[pos + 12]! | (bytes[pos + 13]! << 8);
      const textLen = bytes[pos + 14]! | (bytes[pos + 15]! << 8);
      pos += 16;
      if (startCol + cellCount > cols) {
        throw new FrameDecodeError(
          `run ${startCol}+${cellCount} on row ${row} exceeds ${cols} columns`,
        );
      }
      if (pos + textLen > size) need(textLen, "run text");
      const text = textLen === 0 ? "" : readUtf8(bytes, pos, pos + textLen);
      pos += textLen;
      runs.push({ startCol, cellCount, fg, bg, attrs, text });
    }
    dirtyRows.push({ row, wrapped: (rowFlags & ROW_FLAGS.WRAPPED) !== 0, runs });
  }

  return {
    version,
    frameFlags: flags,
    extraFlags: extra,
    mouseMode: bytes[6]!,
    cursorStyle: bytes[7]!,
    cols,
    rows,
    cursorCol: view.getUint16(12, true),
    cursorRow: view.getUint16(14, true),
    scrollbackLen: view.getUint32(16, true),
    viewportOffset: view.getUint32(20, true),
    seq: view.getUint32(24, true),
    sessionId,
    title,
    dirtyRows,
    fullSnapshot: (flags & FRAME_FLAGS.FULL_SNAPSHOT) !== 0,
    altScreen: (flags & FRAME_FLAGS.ALT_SCREEN) !== 0,
    cursorVisible: (flags & FRAME_FLAGS.CURSOR_VISIBLE) !== 0,
    followBottom: (flags & FRAME_FLAGS.FOLLOW_BOTTOM) !== 0,
    bracketedPaste: (flags & FRAME_FLAGS.BRACKETED_PASTE) !== 0,
    appCursorKeys: (flags & FRAME_FLAGS.APP_CURSOR_KEYS) !== 0,
    focusEvents: (flags & FRAME_FLAGS.FOCUS_EVENTS) !== 0,
    reverseVideo: (flags & FRAME_FLAGS.REVERSE_VIDEO) !== 0,
    bell: (extra & EXTRA_FLAGS.BELL) !== 0,
    kittyKeyboard: (extra & EXTRA_FLAGS.KITTY_KEYBOARD) !== 0,
  };
}

// ---------------------------------------------------------------- colours

export const COLOR_TAG = { DEFAULT: 0, PALETTE: 1, RGB: 2 } as const;

export type UnpackedColor =
  | { kind: "default" }
  | { kind: "palette"; index: number }
  | { kind: "rgb"; r: number; g: number; b: number };

export function unpackColor(packed: number): UnpackedColor {
  switch (packed >>> 24) {
    case COLOR_TAG.PALETTE:
      return { kind: "palette", index: packed & 0xff };
    case COLOR_TAG.RGB:
      return { kind: "rgb", r: (packed >>> 16) & 0xff, g: (packed >>> 8) & 0xff, b: packed & 0xff };
    default:
      return { kind: "default" };
  }
}

/** Standard xterm 256-colour table as `0xRRGGBB`; themes override entries 0-15. */
export const DEFAULT_PALETTE: readonly number[] = buildPalette();

function buildPalette(): number[] {
  const table = [
    0x000000, 0xcd0000, 0x00cd00, 0xcdcd00, 0x0000ee, 0xcd00cd, 0x00cdcd, 0xe5e5e5,
    0x7f7f7f, 0xff0000, 0x00ff00, 0xffff00, 0x5c5cff, 0xff00ff, 0x00ffff, 0xffffff,
  ];
  const levels = [0, 95, 135, 175, 215, 255];
  for (const r of levels) {
    for (const g of levels) for (const b of levels) table.push((r << 16) | (g << 8) | b);
  }
  for (let i = 0; i < 24; i++) table.push((8 + i * 10) * 0x010101);
  return table;
}

/** Resolve a packed colour to `0xRRGGBB`. */
export function resolveColor(
  packed: number,
  defaultRgb: number,
  palette: readonly number[] = DEFAULT_PALETTE,
): number {
  switch (packed >>> 24) {
    case COLOR_TAG.PALETTE:
      return palette[packed & 0xff] ?? defaultRgb;
    case COLOR_TAG.RGB:
      return packed & 0xffffff;
    default:
      return defaultRgb;
  }
}

/** Linear light of every channel value. */
const LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});

/** WCAG relative luminance of `0xRRGGBB`. */
export function relativeLuminance(rgb: number): number {
  return (
    0.2126 * LINEAR[(rgb >>> 16) & 0xff]! +
    0.7152 * LINEAR[(rgb >>> 8) & 0xff]! +
    0.0722 * LINEAR[rgb & 0xff]!
  );
}

/** WCAG contrast ratio, 1..21. */
export function contrastRatio(a: number, b: number): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return la > lb ? (la + 0.05) / (lb + 0.05) : (lb + 0.05) / (la + 0.05);
}

/** Linear mix of two `0xRRGGBB` colours; `t` = 0 gives `a`, 1 gives `b`. */
export function mixRgb(a: number, b: number, t: number): number {
  const channel = (shift: number): number => {
    const from = (a >>> shift) & 0xff;
    return Math.round(from + (((b >>> shift) & 0xff) - from) * t) << shift;
  };
  return channel(16) | channel(8) | channel(0);
}

/**
 * Move `fg` toward white or black by the smallest amount that reaches
 * `minimum` contrast on `bg`. Prefers the side `fg` is already on; when neither
 * side can reach the ratio, returns whichever extreme contrasts more.
 */
export function ensureContrast(fg: number, bg: number, minimum: number): number {
  if (minimum <= 1 || contrastRatio(fg, bg) >= minimum) return fg;
  const lighter = relativeLuminance(fg) >= relativeLuminance(bg);
  const targets = lighter ? [0xffffff, 0x000000] : [0x000000, 0xffffff];
  for (const target of targets) {
    if (contrastRatio(target, bg) < minimum) continue;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 8; i++) {
      const mid = (low + high) / 2;
      const color = mixRgb(fg, target, mid);
      // Crossing the background colour first lowers contrast; only count the far side.
      const passed =
        contrastRatio(color, bg) >= minimum &&
        relativeLuminance(color) > relativeLuminance(bg) === (target === 0xffffff);
      if (passed) high = mid;
      else low = mid;
    }
    return mixRgb(fg, target, high);
  }
  return contrastRatio(0xffffff, bg) >= contrastRatio(0x000000, bg) ? 0xffffff : 0x000000;
}
