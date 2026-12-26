import assert from "node:assert/strict";
import test from "node:test";
import { THEMES, parseColor } from "../../../web/src/themes.ts";
import { blend, contrast, glassOpacity, neighbour, quotePaths, savedOpacity } from "./logic.ts";

test("paths survive the shell", () => {
  assert.equal(quotePaths(["/tmp/a.txt", "/tmp/it's here/b"]), "/tmp/a.txt '/tmp/it'\\''s here/b' ");
  assert.equal(quotePaths(["/tmp/$(rm)"]), "'/tmp/$(rm)' ");
  assert.equal(quotePaths(["/tmp/中文"]), "/tmp/中文 ");
});

test("the neighbour is the nearest pane that shares an edge", () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  // One pane on the left; on the right a small one above a tall one.
  const boxes = [box(0, 0, 50, 100), box(51, 0, 100, 30), box(51, 31, 100, 100)];
  assert.equal(neighbour(boxes, 0, "right"), 2);
  assert.equal(neighbour(boxes, 1, "left"), 0);
  assert.equal(neighbour(boxes, 1, "down"), 2);
  assert.equal(neighbour(boxes, 2, "up"), 1);
  assert.equal(neighbour(boxes, 0, "left"), -1);
  assert.equal(neighbour(boxes, 0, "up"), -1);
});

test("contrast is as WCAG defines it", () => {
  assert.equal(contrast(0x000000, 0xffffff), 21);
  assert.equal(contrast(0x777777, 0x777777), 1);
  assert.equal(contrast(0x767676, 0xffffff).toFixed(2), "4.54");
  assert.equal(blend(0x000000, 0xffffff, 0.8), 0x333333);
  assert.equal(blend(0x123456, 0xffffff, 1), 0x123456);
});

test("every theme starts as glass that reads over any desktop", () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    const [bg, fg] = [parseColor(theme.background!)!.rgb, parseColor(theme.foreground!)!.rgb];
    const percent = glassOpacity(bg, fg);
    assert.ok(percent >= 72 && percent < 100, `${name}: ${percent}`);
    for (const desktop of [0x000000, 0xffffff]) {
      const got = contrast(blend(bg, desktop, percent / 100), fg);
      assert.ok(got >= Math.min(7, contrast(bg, fg) * 0.9), `${name} over ${desktop}: ${got}`);
    }
  }
});

test("only an opacity from the slider's range is taken back", () => {
  assert.deepEqual(["85", "50", "100"].map(savedOpacity), [85, 50, 100]);
  assert.deepEqual([null, "", "0", "49", "101", "x"].map(savedOpacity), [null, null, null, null, null, null]);
});
