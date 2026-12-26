import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeKeyEvent, encodeMouseEvent, encodePaste, preparePaste, type KeyEncodeOptions } from "../src/input.ts";

/** "C-S-a" style notation: C ctrl, A alt, S shift, M meta. */
function press(spec: string, options: KeyEncodeOptions = {}, code?: string): string | null {
  const parts = spec.split("-");
  const key = parts.pop()!;
  const has = (m: string): boolean => parts.includes(m);
  return encodeKeyEvent(
    { key, code, ctrlKey: has("C"), altKey: has("A"), shiftKey: has("S"), metaKey: has("M") },
    options,
  );
}

test("printable keys pass through as text", () => {
  for (const key of ["a", "Z", " ", "é", "漢", "😀"]) assert.equal(encodeKeyEvent({ key }), key);
  for (const key of ["Shift", "Control", "Dead", "Process", "Unidentified", "CapsLock"]) {
    assert.equal(encodeKeyEvent({ key }), null);
  }
  assert.equal(encodeKeyEvent({ key: "a", isComposing: true }), null);
  assert.equal(encodeKeyEvent({ key: "a", keyCode: 229 }), null);
  assert.equal(press("M-c"), null);
});

test("Ctrl+A..Z and Ctrl punctuation", () => {
  for (let i = 0; i < 26; i++) {
    assert.equal(press(`C-${String.fromCharCode(97 + i)}`), String.fromCharCode(i + 1));
  }
  assert.equal(press("C- "), "\x00");
  assert.equal(press("C-["), "\x1b");
  assert.equal(press("C-\\"), "\x1c");
  assert.equal(press("C-]"), "\x1d");
  assert.equal(press("C-/"), "\x1f");
  assert.equal(press("C-A-a"), "\x1b\x01");
  assert.equal(press("C-с", {}, "KeyC"), "\x03", "Cyrillic layout");
  assert.equal(press("C-c", { kittyKeyboard: true }), "\x03", "interrupt never changes");
});

test("cursor keys respect DECCKM and modifiers", () => {
  const letters = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D", Home: "H", End: "F" };
  for (const [key, letter] of Object.entries(letters)) {
    assert.equal(press(key), `\x1b[${letter}`);
    assert.equal(press(key, { appCursorKeys: true }), `\x1bO${letter}`);
    ["S", "A", "S-A", "C", "S-C", "A-C", "S-A-C"].forEach((mods, i) => {
      assert.equal(press(`${mods}-${key}`, { appCursorKeys: true }), `\x1b[1;${i + 2}${letter}`);
    });
  }
  assert.equal(press("A-ArrowLeft", { isMac: true }), "\x1bb");
  assert.equal(press("A-ArrowRight", { isMac: true }), "\x1bf");
});

test("editing and function keys", () => {
  const expected: Record<string, string> = {
    Insert: "\x1b[2~", Delete: "\x1b[3~", PageUp: "\x1b[5~", PageDown: "\x1b[6~",
    F1: "\x1bOP", F2: "\x1bOQ", F3: "\x1bOR", F4: "\x1bOS", F5: "\x1b[15~", F6: "\x1b[17~",
    F7: "\x1b[18~", F8: "\x1b[19~", F9: "\x1b[20~", F10: "\x1b[21~", F11: "\x1b[23~", F12: "\x1b[24~",
    Enter: "\r", Tab: "\t", Backspace: "\x7f", Escape: "\x1b",
  };
  for (const [key, bytes] of Object.entries(expected)) {
    assert.equal(press(key), bytes, key);
    assert.equal(press(key, { kittyKeyboard: true }), bytes, `${key} unmodified under CSI-u`);
  }
  assert.equal(press("S-F1"), "\x1b[1;2P");
  assert.equal(press("C-F5"), "\x1b[15;5~");
  assert.equal(press("C-Delete"), "\x1b[3;5~");
  assert.equal(press("S-Tab"), "\x1b[Z");
  assert.equal(press("A-Backspace"), "\x1b\x7f");
  assert.equal(press("C-Backspace"), "\b");
  assert.equal(press("A-Enter"), "\x1b\r");
});

test("CSI-u covers modified keys only when asked for", () => {
  const kitty = { kittyKeyboard: true };
  assert.equal(press("S-Enter"), "\r");
  assert.equal(press("S-Enter", kitty), "\x1b[13;2u");
  assert.equal(press("C-Enter", kitty), "\x1b[13;5u");
  assert.equal(press("S-Enter", { modifiedEnterAsCsiU: true }), "\x1b[13;2u");
  assert.equal(press("C-Backspace", { modifiedEnterAsCsiU: true }), "\b");
  assert.equal(press("S-Tab", kitty), "\x1b[Z");
  assert.equal(press("C-Tab", kitty), "\x1b[9;5u");
  assert.equal(press("C-i", kitty), "\x1b[105;5u");
  assert.equal(press("C-S-P", kitty), "\x1b[112;6u");
  assert.equal(press("C-;", kitty), "\x1b[59;5u");
  assert.equal(press("C-;"), null);
});

test("Option is Meta on macOS only when enabled", () => {
  const meta = { isMac: true, macOptionIsMeta: true };
  assert.equal(press("A-ƒ", meta, "KeyF"), "\x1bf");
  assert.equal(press("A-S-Ï", meta, "KeyF"), "\x1bF");
  assert.equal(press("A-Dead", meta, "KeyE"), "\x1be");
  assert.equal(press("A-≥", meta, "Period"), "\x1b.");
  assert.equal(press("A-ƒ", { isMac: true }, "KeyF"), "ƒ");
  assert.equal(press("A-Dead", { isMac: true }, "KeyE"), null);
  assert.equal(press("A-f"), "\x1bf");
});

test("AltGr text is not treated as Ctrl+Alt", () => {
  const event = { key: "@", ctrlKey: true, altKey: true, getModifierState: (k: string) => k === "AltGraph" };
  assert.equal(encodeKeyEvent(event), "@");
});

test("SGR mouse reports", () => {
  const at = { col: 4, row: 9 };
  assert.equal(encodeMouseEvent({ type: "down", button: "left", ...at }, 0x12), "\x1b[<0;5;10M");
  assert.equal(encodeMouseEvent({ type: "up", button: "right", ...at }, 0x12), "\x1b[<2;5;10m");
  assert.equal(encodeMouseEvent({ type: "down", button: "wheelDown", ...at }, 0x12), "\x1b[<65;5;10M");
  assert.equal(
    encodeMouseEvent({ type: "down", button: "left", ...at, shiftKey: true, altKey: true, ctrlKey: true }, 0x12),
    "\x1b[<28;5;10M",
  );
  assert.equal(encodeMouseEvent({ type: "move", button: "left", ...at }, 0x13), "\x1b[<32;5;10M");
  assert.equal(encodeMouseEvent({ type: "move", button: "none", ...at }, 0x14), "\x1b[<35;5;10M");
});

test("mouse modes filter the events they do not report", () => {
  const move = { type: "move", button: "none", col: 0, row: 0 } as const;
  const held = { ...move, button: "left" } as const;
  const up = { ...held, type: "up" } as const;
  assert.equal(encodeMouseEvent({ ...held, type: "down" }, 0x10), null);
  assert.equal(encodeMouseEvent(up, 0x11), null);
  assert.equal(encodeMouseEvent(held, 0x12), null);
  assert.equal(encodeMouseEvent(move, 0x13), null);
});

test("legacy mouse encodings", () => {
  const down = { type: "down", button: "left", col: 0, row: 1 } as const;
  assert.equal(encodeMouseEvent({ ...down, ctrlKey: true }, 1), "\x1b[M !\"");
  assert.equal(encodeMouseEvent({ ...down, type: "up" }, 2), "\x1b[M#!\"");
  assert.equal(encodeMouseEvent({ ...down, col: 95 }, 2), null);
  assert.equal(encodeMouseEvent({ ...down, col: 200 }, 0x22), `\x1b[M ${String.fromCharCode(233)}"`);
});

test("paste wrapping", () => {
  assert.equal(encodePaste("a\r\nb\tc", true), "\x1b[200~a\r\nb\tc\x1b[201~");
  assert.equal(encodePaste("a\r\nb\nc", false), "a\rb\rc");
  assert.equal(encodePaste("x\x1b[201~\rrm", true), null);
  assert.equal(encodePaste("", true), null);
  assert.deepEqual(preparePaste("éé", { bracketedPaste: true, maxBytes: 3 }), { ok: false, reason: "oversize", bytes: 4 });
});
