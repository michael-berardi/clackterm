import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ATTRS, DEFAULT_PALETTE, FrameDecodeError, contrastRatio, decodeFrame, ensureContrast,
  resolveColor, unpackColor,
} from "../src/protocol.ts";
import { THEMES, parseColor, resolveTheme } from "../src/themes.ts";
import { charWidth, isPlainText, rowCells, splitCells } from "../src/text.ts";
import { encodeFrame } from "./encode-frame.ts";

const sample = encodeFrame({
  flags: 0xb5, mouse: 0x13, cursorStyle: 5, cols: 80, rows: 24, cursor: [7, 0xffff],
  scrollback: 70000, offset: 3, seq: 0xfffffffe, session: "pané-1", title: "vim — a", extra: 0x0a,
  lines: [
    { row: 2, wrapped: true, runs: [
      { col: 0, text: "héllo", fg: 0x01000004, bg: 0x02102030, attrs: ATTRS.BOLD | ATTRS.HAS_HYPERLINK },
      { col: 5, cells: 2, text: "漢" },
    ] },
    { row: 23, runs: [] },
  ],
});

test("decodes every header field, row and run", () => {
  const f = decodeFrame(sample);
  assert.deepEqual(
    [f.cols, f.rows, f.cursorCol, f.cursorRow, f.scrollbackLen, f.viewportOffset, f.seq],
    [80, 24, 7, 0xffff, 70000, 3, 0xfffffffe],
  );
  assert.deepEqual([f.sessionId, f.title, f.mouseMode, f.cursorStyle], ["pané-1", "vim — a", 0x13, 5]);
  assert.deepEqual(
    [f.fullSnapshot, f.altScreen, f.cursorVisible, f.followBottom],
    [true, false, true, false],
  );
  assert.deepEqual(
    [f.bracketedPaste, f.appCursorKeys, f.focusEvents, f.reverseVideo, f.bell, f.kittyKeyboard],
    [true, true, false, true, true, true],
  );
  assert.deepEqual(f.dirtyRows, [
    { row: 2, wrapped: true, runs: [
      { startCol: 0, cellCount: 5, fg: 0x01000004, bg: 0x02102030, attrs: 0x401, text: "héllo" },
      { startCol: 5, cellCount: 2, fg: 0, bg: 0, attrs: 0, text: "漢" },
    ] },
    { row: 23, wrapped: false, runs: [] },
  ]);
});

test("decodes ArrayBuffers and views at an odd offset", () => {
  const shifted = new Uint8Array(sample.length + 3);
  shifted.set(sample, 3);
  assert.deepEqual(decodeFrame(shifted.subarray(3)), decodeFrame(sample.buffer as ArrayBuffer));
});

test("a frame without a title reports null", () => {
  assert.equal(decodeFrame(encodeFrame({ cols: 2, rows: 1, lines: [] })).title, null);
});

test("rejects malformed frames at every truncation point", () => {
  for (let n = 0; n < sample.length; n++) {
    assert.throws(() => decodeFrame(sample.subarray(0, n)), FrameDecodeError, `length ${n}`);
  }
  const bad = (index: number, value: number): Uint8Array => {
    const copy = sample.slice();
    copy[index] = value;
    return copy;
  };
  assert.throws(() => decodeFrame(bad(0, 0)), /magic/);
  assert.throws(() => decodeFrame(bad(4, 2)), /version 2/);
  assert.throws(() => decodeFrame(encodeFrame({ cols: 4, rows: 1, lines: [{ row: 1, runs: [] }] })), /row index/);
  assert.throws(
    () => decodeFrame(encodeFrame({ cols: 4, rows: 1, lines: [{ row: 0, runs: [{ col: 2, text: "abc" }] }] })),
    /exceeds 4 columns/,
  );
});

test("unpacks default, palette and RGB colours", () => {
  assert.deepEqual(unpackColor(0), { kind: "default" });
  assert.deepEqual(unpackColor(0x010000c8), { kind: "palette", index: 200 });
  assert.deepEqual(unpackColor(0x02ff8001), { kind: "rgb", r: 255, g: 128, b: 1 });
  assert.equal(resolveColor(0, 0x123456), 0x123456);
  assert.equal(resolveColor(0x02000000, 0x123456), 0);
});

test("256-colour table follows the xterm cube and grey ramp", () => {
  assert.equal(DEFAULT_PALETTE.length, 256);
  assert.equal(DEFAULT_PALETTE[16], 0x000000);
  assert.equal(DEFAULT_PALETTE[196], 0xff0000);
  assert.equal(DEFAULT_PALETTE[67], 0x5f87af);
  assert.equal(DEFAULT_PALETTE[231], 0xffffff);
  assert.equal(DEFAULT_PALETTE[232], 0x080808);
  assert.equal(DEFAULT_PALETTE[255], 0xeeeeee);
});

test("contrast adjustment meets the ratio and leaves passing colours alone", () => {
  assert.equal(Math.round(contrastRatio(0, 0xffffff)), 21);
  assert.equal(ensureContrast(0xcccccc, 0x000000, 4.5), 0xcccccc);
  for (const bg of [0x000000, 0xffffff, 0x282c34, 0x777777, 0xffff00]) {
    for (const fg of [0x000000, 0x333333, 0x0000ee, 0x808080, 0xffffff, bg]) {
      assert.ok(contrastRatio(ensureContrast(fg, bg, 4.5), bg) >= 4.5, `${fg.toString(16)} on ${bg.toString(16)}`);
    }
  }
  assert.equal(ensureContrast(0x777777, 0x777777, 21), 0x000000);
});

test("themes parse and override the first 16 palette entries", () => {
  for (const theme of Object.values(THEMES)) resolveTheme(theme);
  const theme = resolveTheme({ background: "#00000000", red: "rgb(1, 2, 3)", extendedAnsi: ["#abc"] });
  assert.equal(theme.background.alpha, 0);
  assert.equal(theme.palette[1], 0x010203);
  assert.equal(theme.palette[16], 0xaabbcc);
  assert.deepEqual(parseColor("rgba(255, 0, 0, 0.5)"), { rgb: 0xff0000, alpha: 0.5 });
  assert.equal(parseColor("#12345"), null);
  assert.throws(() => resolveTheme({ red: "tomato" }), /red colour "tomato"/);
});

test("cell splitting trusts the engine's cell count", () => {
  assert.deepEqual(splitCells("👩‍💻", 2), [{ text: "👩‍💻", width: 2 }]);
  assert.deepEqual(splitCells("❤️", 2), [{ text: "❤️", width: 2 }]);
  assert.deepEqual(splitCells("🇫🇷", 2), [{ text: "🇫🇷", width: 2 }]);
  assert.deepEqual(splitCells("e\u0301", 1), [{ text: "e\u0301", width: 1 }]);
  assert.deepEqual(splitCells("ab", 2).map((c) => c.width), [1, 1]);
  assert.deepEqual(splitCells("a", 2), [{ text: "a", width: 1 }]);
  assert.deepEqual(splitCells("漢字", 4).map((c) => c.width), [2, 2]);
  assert.equal(splitCells("abcdef", 3).length, 3);
  assert.deepEqual(
    rowCells([{ startCol: 1, cellCount: 2, text: "漢" }, { startCol: 3, cellCount: 1, text: "x" }], 5),
    [" ", "漢", "", "x", " "],
  );
});

test("run text is read as TextDecoder reads it, valid or not", () => {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const frameWith = (text: Uint8Array): Uint8Array => {
    const frame = encodeFrame({ cols: 200, rows: 1, lines: [{ row: 0, runs: [{ col: 0, cells: 1, text: "" }] }] });
    const out = new Uint8Array(frame.length + text.length);
    out.set(frame);
    out.set(text, frame.length);
    out[frame.length - 2] = text.length;
    return out;
  };
  const check = (text: Uint8Array): void =>
    assert.equal(decodeFrame(frameWith(text)).dirtyRows[0]!.runs[0]!.text, decoder.decode(text), [...text].join(" "));
  for (const text of ["", "a", "é", "中", "한국어 中文", "─│┌", "\u07ff\u0800\ud7ff\ue000\uffff\ufeff", "👩‍💻x", "a".repeat(24), "é".repeat(30), "中".repeat(80)]) {
    check(new TextEncoder().encode(text));
  }
  const parts = [0x00, 0x41, 0x7f, 0x80, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe4, 0xed, 0xef, 0xf0, 0xf4, 0xf5, 0xff];
  for (const a of parts) for (const b of parts) for (const c of parts) {
    check(Uint8Array.of(a, b, c));
    check(Uint8Array.of(0x78, a, b, c, 0x79));
  }
});

test("short ways through text give what the long way gives", () => {
  assert.equal(isPlainText("Plain ~ é"), true);
  for (const text of ["\x1f", "\x7f", "\x9f", "\xad", "\u0301", "中", "─"]) assert.equal(isPlainText(`a${text}`), false);
  const slow = (text: string, count: number, cols: number, startCol: number): string[] => {
    const out = new Array<string>(cols).fill(" ");
    let col = startCol;
    for (const cell of splitCells(text, count)) if (col < cols) out[col++] = cell.text;
    return out;
  };
  for (const [text, count, col] of [["hello é", 7, 1], ["hello", 3, 0], ["hello", 5, 6], ["ab", 4, 0]] as const) {
    assert.deepEqual(rowCells([{ startCol: col, cellCount: count, text }], 9), slow(text, count, 9, col), text);
  }
  // Asked twice, because the answer is remembered.
  for (let round = 0; round < 2; round++) {
    assert.deepEqual([0x41, 0x301, 0x200d, 0x2500, 0x4e2d, 0xac00, 0xff01, 0xffff, 0x1f600].map(charWidth), [1, 0, 0, 1, 2, 2, 2, 1, 2]);
  }
});
