import assert from "node:assert/strict";
import { test } from "node:test";
import { ATTRS } from "../src/protocol.ts";
import { boxArms, drawGlyph, glyphRects, isGeometricGlyph, shadeAlpha, type GlyphContext } from "../src/glyphs.ts";
import { detectLinks, findUrls, hyperlinkSpanAt, isSafeLink, linkAt } from "../src/links.ts";
import {
  extractSelectionText, lineRangeAt, selectedColumns, unionRange, wordRangeAt, type SelectionLine,
} from "../src/selection.ts";
import { rowCells } from "../src/text.ts";

const COLS = 10;
function screen(...lines: string[]): SelectionLine[] {
  // A leading "+" marks a soft-wrapped continuation.
  return lines.map((line) => {
    const wrapped = line.startsWith("+");
    const text = wrapped ? line.slice(1) : line;
    return { wrapped, cells: rowCells([{ startCol: 0, cellCount: COLS, text }], COLS) };
  });
}
const range = (l1: number, c1: number, l2: number, c2: number) => ({
  start: { line: l1, col: c1 }, end: { line: l2, col: c2 },
});

test("extracts text across hard and soft line ends", () => {
  const lines = screen("one  ", "0123456789", "+abc", "", "end");
  const get = (n: number) => lines[n];
  assert.deepEqual(extractSelectionText(range(0, 1, 4, 2), COLS, get), {
    text: "ne\n0123456789abc\n\nen", complete: true,
  });
  assert.equal(extractSelectionText(range(1, 8, 2, 1), COLS, get).text, "89a");
  assert.equal(extractSelectionText(range(3, 0, 6, 1), COLS, get).complete, false);
});

test("a space at the wrap point survives", () => {
  const lines = screen("word next ", "+line");
  assert.equal(extractSelectionText(range(0, 0, 1, 4), COLS, (n) => lines[n]).text, "word next line");
});

test("wide characters are never split", () => {
  const [line] = screen("a漢b");
  assert.deepEqual(selectedColumns(range(0, 2, 0, 3), 0, COLS, line!.cells), [1, 3]);
  assert.deepEqual(selectedColumns(range(0, 0, 0, 2), 0, COLS, line!.cells), [0, 3]);
  assert.equal(extractSelectionText(range(0, 2, 0, 4), COLS, () => line).text, "漢b");
});

test("word and line selection follow wraps", () => {
  const lines = screen("x src/main", "+.ts (ok)", "next");
  const get = (n: number) => lines[n];
  assert.deepEqual(wordRangeAt({ line: 1, col: 1 }, COLS, get), range(0, 2, 1, 3));
  assert.deepEqual(wordRangeAt({ line: 0, col: 1 }, COLS, get), range(0, 1, 0, 2));
  assert.deepEqual(wordRangeAt({ line: 1, col: 4 }, COLS, get), range(1, 4, 1, 5));
  assert.deepEqual(lineRangeAt(1, COLS, get), range(0, 0, 1, COLS));
  assert.deepEqual(unionRange(range(0, 2, 0, 5), range(1, 0, 1, 3)), range(0, 2, 1, 3));
});

test("finds URLs and trims surrounding punctuation", () => {
  const urls = (s: string) => findUrls(s).map((u) => u.url);
  assert.deepEqual(urls("see https://a.io/x?y=1&z=2#f, or (http://b.co/p)."), ["https://a.io/x?y=1&z=2#f", "http://b.co/p"]);
  assert.deepEqual(urls("https://en.wikipedia.org/wiki/Rust_(language)"), ["https://en.wikipedia.org/wiki/Rust_(language)"]);
  assert.deepEqual(urls("open file:///tmp/a.txt│ftp://x.y"), ["file:///tmp/a.txt"]);
  assert.deepEqual(urls("https:// http:// nothing"), []);
});

test("links span soft-wrapped rows and hit-test by cell", () => {
  const rows = screen("go http://", "+a.io/paths", "+/x done", "http://b.c");
  const links = detectLinks(rows);
  assert.deepEqual(links.map((l) => l.url), ["http://a.io/paths/x", "http://b.c"]);
  assert.deepEqual(links[0]!.spans, [
    { row: 0, startCol: 3, endCol: 10 }, { row: 1, startCol: 0, endCol: 10 }, { row: 2, startCol: 0, endCol: 2 },
  ]);
  assert.equal(linkAt(rows, 2, 1)?.url, "http://a.io/paths/x");
  assert.equal(linkAt(rows, 2, 2), null);
  assert.equal(linkAt(rows, 0, 0), null);
  const [wide] = screen("漢http://a");
  assert.deepEqual(linkAt([wide!], 0, 2)?.spans, [{ row: 0, startCol: 2, endCol: 10 }]);
});

test("OSC 8 spans join adjacent runs", () => {
  const link = ATTRS.HAS_HYPERLINK;
  const runs = [
    { startCol: 0, cellCount: 2, attrs: link }, { startCol: 2, cellCount: 2, attrs: 0 },
    { startCol: 4, cellCount: 2, attrs: link }, { startCol: 6, cellCount: 1, attrs: link | ATTRS.BOLD },
    { startCol: 9, cellCount: 1, attrs: link },
  ];
  assert.deepEqual(hyperlinkSpanAt(runs, 3, 1), { row: 3, startCol: 0, endCol: 2 });
  assert.equal(hyperlinkSpanAt(runs, 3, 3), null);
  assert.deepEqual(hyperlinkSpanAt(runs, 3, 6), { row: 3, startCol: 4, endCol: 7 });
  assert.equal(hyperlinkSpanAt(runs, 3, 7), null);
  assert.deepEqual(hyperlinkSpanAt(runs, 3, 9), { row: 3, startCol: 9, endCol: 10 });
  assert.equal(isSafeLink("javascript:alert(1)"), false);
  assert.equal(isSafeLink("HTTPS://a.b"), true);
});

type Rect = [number, number, number, number];
function rects(cp: number, w: number, h: number): Rect[] {
  const out: Rect[] = [];
  const noop = (): void => {};
  const ctx = {
    beginPath: noop, fill: noop, moveTo: noop, lineTo: noop, arcTo: noop, closePath: noop, stroke: noop,
    rect: (x: number, y: number, rw: number, rh: number) => void out.push([x, y, rw, rh]),
    lineWidth: 1, strokeStyle: "", fillStyle: "", globalAlpha: 1, lineCap: "butt",
  } as unknown as GlyphContext;
  assert.equal(drawGlyph(ctx, cp, 0, 0, w, h), true);
  return out;
}

test("every box and block glyph draws whole pixels inside its cell", () => {
  for (const [w, h] of [[7, 15], [8, 17], [16, 33], [19, 40], [24, 51]] as const) {
    for (let cp = 0x2500; cp <= 0x259f; cp++) {
      for (const r of rects(cp, w, h)) {
        assert.ok(r.every(Number.isInteger) && r[2] > 0 && r[3] > 0, `U+${cp.toString(16)} ${w}x${h} ${r}`);
        assert.ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= w && r[1] + r[3] <= h, `U+${cp.toString(16)} ${w}x${h} ${r}`);
      }
    }
    for (let cp = 0x2801; cp <= 0x28ff; cp++) {
      const dots = rects(cp, w, h);
      assert.equal(dots.length, [...(cp - 0x2800).toString(2)].filter((b) => b === "1").length);
      assert.equal(new Set(dots.map(String)).size, dots.length);
    }
  }
});

test("box arms reach the edge they point at, so neighbours meet", () => {
  const [w, h] = [16, 33];
  let drawn = 0;
  for (let cp = 0x2500; cp <= 0x257f; cp++) {
    const arms = boxArms(cp);
    if (!arms) continue;
    drawn++;
    const all = rects(cp, w, h);
    assert.equal(all.some((r) => r[1] === 0), arms[0] > 0, `up U+${cp.toString(16)}`);
    assert.equal(all.some((r) => r[0] + r[2] === w), arms[1] > 0, `right U+${cp.toString(16)}`);
    assert.equal(all.some((r) => r[1] + r[3] === h), arms[2] > 0, `down U+${cp.toString(16)}`);
    assert.equal(all.some((r) => r[0] === 0), arms[3] > 0, `left U+${cp.toString(16)}`);
  }
  assert.equal(drawn, 128 - 12 - 7);
});

test("complementary blocks tile the cell exactly", () => {
  const area = (cp: number) => rects(cp, 15, 33).reduce((sum, r) => sum + r[2] * r[3], 0);
  for (const [a, b] of [[0x2580, 0x2584], [0x258c, 0x2590], [0x259a, 0x259e], [0x2598, 0x259f], [0x259d, 0x2599]]) {
    assert.equal(area(a!) + area(b!), 15 * 33);
  }
  assert.equal(isGeometricGlyph(0x25a0), false);
});

test("glyph rectangles are what drawGlyph draws, for every cell size", () => {
  // More sizes than are remembered, twice.
  for (let round = 0; round < 2; round++) {
    for (let w = 7; w < 19; w++) {
      for (const cp of [0x2500, 0x254b, 0x256c, 0x2504, 0x2584, 0x258f, 0x259f, 0x28ff]) {
        assert.deepEqual(rects(cp, w, w * 2 + 1).flat(), [...glyphRects(cp, w, w * 2 + 1)!]);
      }
    }
  }
  for (const cp of [0x256d, 0x2571, 0x2592, 0xe0b0, 0x41]) assert.equal(glyphRects(cp, 8, 17), null);
  assert.deepEqual([0x2590, 0x2591, 0x2592, 0x2593, 0x2594].map(shadeAlpha), [0, 0.25, 0.5, 0.75, 0]);
});
