import assert from "node:assert/strict";
import test from "node:test";
import { neighbour, quotePaths } from "./logic.ts";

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
