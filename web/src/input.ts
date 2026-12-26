/** Keyboard, mouse and paste encoders. Pure functions, no DOM required. */

import { MOUSE_MODE } from "./protocol.ts";

/** The subset of `KeyboardEvent` the encoder reads. */
export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  getModifierState?(key: string): boolean;
}

export interface KeyEncodeOptions {
  /** DECCKM. */
  appCursorKeys?: boolean;
  /** The application asked for CSI-u / modifyOtherKeys reporting. */
  kittyKeyboard?: boolean;
  /**
   * Send CSI-u for modified Enter even when the application did not ask.
   * Useful behind tmux; a bare shell would echo the sequence.
   */
  modifiedEnterAsCsiU?: boolean;
  macOptionIsMeta?: boolean;
  isMac?: boolean;
}

const ESC = "\x1b";

const CURSOR_KEYS: Readonly<Record<string, string>> = {
  ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D", Home: "H", End: "F",
};
const TILDE_KEYS: Readonly<Record<string, number>> = {
  Insert: 2, Delete: 3, PageUp: 5, PageDown: 6,
  F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24,
  F13: 25, F14: 26, F15: 28, F16: 29, F17: 31, F18: 32, F19: 33, F20: 34,
};
const SS3_KEYS: Readonly<Record<string, string>> = { F1: "P", F2: "Q", F3: "R", F4: "S" };
const CSI_U_KEYS: Readonly<Record<string, number>> = { Enter: 13, Tab: 9, Backspace: 127, Escape: 27 };

const CODE_PUNCTUATION: Readonly<Record<string, string>> = {
  Space: "  ", Minus: "-_", Equal: "=+", BracketLeft: "[{", BracketRight: "]}", Backslash: "\\|",
  Semicolon: ";:", Quote: "'\"", Backquote: "`~", Comma: ",<", Period: ".>", Slash: "/?",
};
const SHIFTED_DIGITS = ")!@#$%^&*(";

/** US-layout character for a physical key; Option and non-Latin layouts hide it in `key`. */
function charFromCode(code: string | undefined, shift: boolean): string | null {
  if (!code) return null;
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter) return shift ? letter : letter.toLowerCase();
  const digit = /^(Digit|Numpad)([0-9])$/.exec(code);
  if (digit) return shift && digit[1] === "Digit" ? SHIFTED_DIGITS[Number(digit[2])]! : digit[2]!;
  return CODE_PUNCTUATION[code]?.[shift ? 1 : 0] ?? null;
}

function controlByte(char: string): string | null {
  const lower = char.toLowerCase();
  if (lower >= "a" && lower <= "z") return String.fromCharCode(lower.charCodeAt(0) - 96);
  switch (char) {
    case " ": case "@": case "2": return "\x00";
    case "[": case "{": case "3": return "\x1b";
    case "\\": case "|": case "4": return "\x1c";
    case "]": case "}": case "5": return "\x1d";
    case "^": case "6": return "\x1e";
    case "_": case "/": case "7": case "-": return "\x1f";
    case "?": case "8": return "\x7f";
    default: return null;
  }
}

const isAscii = (char: string): boolean => char.length === 1 && char >= " " && char <= "~";
const isSingleChar = (key: string): boolean => [...key].length === 1;

/**
 * Encode a keydown as terminal input. Returns null when the terminal should not
 * consume the key (modifiers alone, Cmd shortcuts, IME composition, dead keys).
 */
export function encodeKeyEvent(event: KeyEventLike, options: KeyEncodeOptions = {}): string | null {
  if (event.isComposing || event.keyCode === 229 || event.metaKey) return null;
  const { key } = event;
  const shift = !!event.shiftKey;
  const altGraph = !options.isMac && !!event.getModifierState?.("AltGraph");
  const alt = !!event.altKey && !altGraph;
  const ctrl = !!event.ctrlKey && !altGraph;
  const modifier = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);
  const kitty = !!options.kittyKeyboard;

  const cursor = CURSOR_KEYS[key];
  if (cursor) {
    // Word motion, as macOS terminals send it: shells bind ESC b / ESC f by default.
    if (options.isMac && modifier === 3 && key === "ArrowLeft") return `${ESC}b`;
    if (options.isMac && modifier === 3 && key === "ArrowRight") return `${ESC}f`;
    if (modifier > 1) return `${ESC}[1;${modifier}${cursor}`;
    return `${ESC}${options.appCursorKeys ? "O" : "["}${cursor}`;
  }
  const ss3 = SS3_KEYS[key];
  if (ss3) return modifier > 1 ? `${ESC}[1;${modifier}${ss3}` : `${ESC}O${ss3}`;
  const tilde = TILDE_KEYS[key];
  if (tilde) return `${ESC}[${tilde}${modifier > 1 ? `;${modifier}` : ""}~`;

  const csiU = CSI_U_KEYS[key];
  if (csiU !== undefined) {
    const force = key === "Enter" && !!options.modifiedEnterAsCsiU;
    // Shift+Tab keeps its universal legacy form.
    if (modifier > 1 && (kitty || force) && !(key === "Tab" && modifier === 2)) {
      return `${ESC}[${csiU};${modifier}u`;
    }
    const prefix = alt ? ESC : "";
    if (key === "Enter") return `${prefix}\r`;
    if (key === "Tab") return shift ? `${ESC}[Z` : `${prefix}\t`;
    if (key === "Escape") return prefix + ESC;
    return prefix + (ctrl ? "\b" : "\x7f");
  }

  const metaAlt = alt && (!options.isMac || !!options.macOptionIsMeta);
  if (key === "Dead" ? !metaAlt : !isSingleChar(key)) return null;

  if (ctrl) {
    const char = isAscii(key) ? key : charFromCode(event.code, shift);
    if (!char) return null;
    const legacy = controlByte(char);
    // Legacy bytes stay legacy wherever they are unambiguous (Ctrl+C is always
    // ETX). CSI-u covers what they cannot express: Ctrl+I/M/[ and Ctrl+Shift+x.
    const letter = /[a-z]/i.test(char);
    const ambiguous = legacy === null || (letter && shift) || /^[im[]$/i.test(char);
    if (kitty && ambiguous) {
      const unshifted = letter ? char.toLowerCase() : char;
      return `${ESC}[${unshifted.charCodeAt(0)};${modifier}u`;
    }
    if (legacy === null) return null;
    return (alt ? ESC : "") + legacy;
  }
  if (metaAlt) {
    const char = isAscii(key) && !options.isMac ? key : (charFromCode(event.code, shift) ?? key);
    return char === "Dead" ? null : ESC + char;
  }
  return key;
}

// ------------------------------------------------------------------ mouse

export type MouseButton =
  | "left" | "middle" | "right" | "none"
  | "wheelUp" | "wheelDown" | "wheelLeft" | "wheelRight";

export interface TerminalMouseEvent {
  type: "down" | "up" | "move";
  /** For `move`, the held button or `none`. Wheel buttons use `down`. */
  button: MouseButton;
  /** 0-based cell. */
  col: number;
  row: number;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
}

const BUTTON_CODES: Readonly<Record<MouseButton, number>> = {
  left: 0, middle: 1, right: 2, none: 3,
  wheelUp: 64, wheelDown: 65, wheelLeft: 66, wheelRight: 67,
};

/**
 * Encode a mouse event for the frame's `mouse_mode` byte. Returns null when the
 * active mode does not report it, or when the encoding cannot express the cell
 * (legacy X10 coordinates are limited to column/row 95 so the string stays
 * ASCII and survives UTF-8 transport).
 */
export function encodeMouseEvent(event: TerminalMouseEvent, mouseMode: number): string | null {
  const tracking = mouseMode & MOUSE_MODE.TRACKING_MASK;
  const wheel = BUTTON_CODES[event.button] >= 64;
  if (event.col < 0 || event.row < 0) return null;
  switch (tracking) {
    case MOUSE_MODE.X10:
      if (event.type !== "down" || wheel || event.button === "none") return null;
      break;
    case MOUSE_MODE.NORMAL:
      if (event.type === "move") return null;
      break;
    case MOUSE_MODE.BUTTON_EVENT:
      if (event.type === "move" && event.button === "none") return null;
      break;
    case MOUSE_MODE.ANY_EVENT:
      break;
    default:
      return null;
  }
  if (wheel && event.type !== "down") return null;

  let code = BUTTON_CODES[event.button];
  if (event.type === "move") code += 32;
  if (tracking !== MOUSE_MODE.X10) {
    code += (event.shiftKey ? 4 : 0) + (event.altKey ? 8 : 0) + (event.ctrlKey ? 16 : 0);
  }
  const x = event.col + 1;
  const y = event.row + 1;
  if (mouseMode & MOUSE_MODE.SGR) {
    return `${ESC}[<${code};${x};${y}${event.type === "up" ? "m" : "M"}`;
  }
  if (event.type === "up") code = (code & ~3) | 3;
  const limit = mouseMode & MOUSE_MODE.UTF8 ? 2015 : 95;
  if (x > limit || y > limit) return null;
  return `${ESC}[M${String.fromCharCode(32 + code, 32 + x, 32 + y)}`;
}

// ------------------------------------------------------------------ paste

export const PASTE_MAX_BYTES = 1024 * 1024;

export type PasteResult =
  | { ok: true; payload: string }
  | { ok: false; reason: "empty" | "oversize" | "unsafe-controls"; bytes: number };

// An embedded ESC could carry the end-of-paste marker and run the rest as
// keystrokes, so everything beyond Tab/CR/LF is refused, never rewritten.
const UNSAFE_BRACKETED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

/** Build one paste payload, or say why it must not be sent. */
export function preparePaste(
  text: string,
  options: { bracketedPaste: boolean; maxBytes?: number },
): PasteResult {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes === 0) return { ok: false, reason: "empty", bytes };
  if (bytes > (options.maxBytes ?? PASTE_MAX_BYTES)) return { ok: false, reason: "oversize", bytes };
  if (!options.bracketedPaste) return { ok: true, payload: text.replace(/\r?\n/g, "\r") };
  if (UNSAFE_BRACKETED.test(text)) return { ok: false, reason: "unsafe-controls", bytes };
  return { ok: true, payload: `${ESC}[200~${text}${ESC}[201~` };
}

/** `preparePaste` reduced to the payload; null when refused. */
export function encodePaste(text: string, bracketedPaste: boolean): string | null {
  const result = preparePaste(text, { bracketedPaste });
  return result.ok ? result.payload : null;
}
