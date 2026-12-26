/**
 * Times decoding and painting of real engine frames, or compares two versions of the package pixel by pixel.
 * `bench()` times both in turn; `pixels()` counts the pixels in which their pictures differ.
 */
import * as NEW from "../../src/index.ts";
// The version to compare with; esbuild points it elsewhere with `--alias:clackterm-base=...`.
import * as BASE from "clackterm-base";
import { encodeFrame, type RowSpec } from "../encode-frame.ts";
import plain from "bench-data/plain.ctrm";
import mixed from "bench-data/mixed.ctrm";
import dense from "bench-data/dense.ctrm";
import wide from "bench-data/wide.ctrm";

type Lib = typeof NEW;
const kinds: Record<string, Uint8Array> = { plain, mixed, dense, wide };
const libs: Record<string, Lib> = { base: BASE, new: NEW };

function split(data: Uint8Array): Uint8Array[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: Uint8Array[] = [];
  for (let at = 0; at < data.length; ) {
    const size = view.getUint32(at, true);
    out.push(data.slice(at + 4, at + 4 + size));
    at += 4 + size;
  }
  // Rows that stay the same are not painted again: moved by one row in every frame, all of them change.
  out.forEach((frame, n) => {
    const v = new DataView(frame.buffer);
    const rows = v.getUint16(10, true);
    let pos = 36 + v.getUint16(30, true) + v.getUint16(32, true);
    for (let left = v.getUint16(28, true); left > 0; left--) {
      v.setUint16(pos, (v.getUint16(pos, true) + n) % rows, true);
      let runs = v.getUint16(pos + 3, true);
      pos += 5;
      for (; runs > 0; runs--) pos += 16 + v.getUint16(pos + 14, true);
    }
  });
  return out;
}

const median = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1]!;

function surface(lib: Lib, options: NEW.ClackTermSurfaceOptions = {}): NEW.ClackTermSurface {
  const box = document.createElement("div");
  box.style.cssText = "width:1200px;height:800px";
  document.body.replaceChildren(box);
  const term = new lib.ClackTermSurface(box, { fontSize: 13, minimumContrastRatio: 1.2, autoFit: false, ...options });
  term.fit();
  return term;
}

const flush = (term: NEW.ClackTermSurface): Uint8ClampedArray =>
  term.canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data;

export function bench(only = "", rounds = 9): Record<string, unknown> {
  const result: Record<string, unknown> = {
    letterSpacing: "letterSpacing" in CanvasRenderingContext2D.prototype,
    dpr: devicePixelRatio,
  };
  for (const [kind, data] of Object.entries(kinds)) {
    if (!kind.includes(only)) continue;
    const frames = split(data);
    const bytes = frames.reduce((n, f) => n + f.length, 0);
    const loops = Math.ceil(4e6 / bytes) * 4;
    const decode: Record<string, number[]> = { base: [], new: [] };
    const paint: Record<string, number[]> = { base: [], new: [] };
    for (let round = 0; round < rounds; round++) {
      for (const [name, lib] of Object.entries(libs)) {
        let start = performance.now();
        for (let k = 0; k < loops; k++) for (const f of frames) lib.decodeFrame(f);
        decode[name]!.push((performance.now() - start) / (loops * frames.length));
        const term = surface(lib);
        const decoded = frames.map((f) => lib.decodeFrame(f));
        for (const f of decoded.slice(0, 2)) term.applyFrame(f);
        flush(term);
        start = performance.now();
        for (let k = 0; k < 4; k++) for (const f of frames) term.applyFrame(lib.decodeFrame(f));
        flush(term);
        paint[name]!.push((performance.now() - start) / (4 * frames.length));
        term.dispose();
      }
    }
    for (const name of Object.keys(libs)) {
      const d = median(decode[name]!);
      result[`${kind} ${name}`] = `decode ${(d * 1000).toFixed(1)} us (${(bytes / frames.length / 1000 / d).toFixed(0)} MB/s), decode+paint ${median(paint[name]!).toFixed(3)} ms`;
    }
  }
  return result;
}

/** Every kind of character, attribute and colour, with runs cut in many ways. */
function pictures(): Uint8Array[] {
  let seed = 7;
  const below = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  const words = [
    "plain text ", "WAVE fiÅj_|", "é ñ ü ß ", "中文字終端機", "ひらがなカタカナ", "터미널은 ", "「、。」", "┌──┬──┐", "╔══╦══╗", "│  │ ║", "╭──╮╰╯", "┄┄┅┅┆┇",
    "████▓▓▒▒░░", "▁▂▃▄▅▆▇█▀▀", "▉▊▋▌▍▎▏▐▔▕", "▖▗▘▙▚▛▜▝▞▟", "⠁⠃⠇⡇⣇⣧⣷⣿⠀", "╱╲╳", "\ue0b0\ue0b1\ue0b2\ue0b3", "● → ⏺ ✓ ❯", "👩‍💻", "😀", "🇩🇪", "e\u0301a\u0302", "     ", "\xa0",
    "ⅣΩЖ", "━━╋━━",
  ];
  const color = (): number => [0, 0, 0x01000000 | below(256), 0x02000000 | below(0x1000000)][below(4)]!;
  const out: Uint8Array[] = [];
  for (let n = 0; n < 40; n++) {
    const rows = 20;
    const cols = 80;
    const lines: RowSpec[] = [];
    for (let row = 0; row < rows; row++) {
      if (n % 2 === 1 && below(3) === 0) continue;
      const runs: RowSpec["runs"] = [];
      let col = below(4);
      let style = { fg: 0, bg: 0, attrs: 0 };
      for (;;) {
        if (below(3) > 0) style = { fg: color(), bg: color(), attrs: below(2) ? 0 : 1 << below(11) };
        const text = words[below(words.length)]!;
        // As in the engine, wide characters are runs of their own.
        const parts = NEW.splitCells(text, 99).some((c) => c.width === 2) ? NEW.splitCells(text, 99) : [{ text, width: NEW.splitCells(text, 99).length }];
        const width = parts.reduce((sum, part) => sum + part.width, 0);
        if (col + width > cols) break;
        for (const part of parts) {
          runs.push({ col, cells: part.width, text: part.text, ...style });
          col += part.width;
        }
        col += below(3) === 0 ? below(4) : 0;
      }
      lines.push({ row, runs });
    }
    out.push(encodeFrame({
      cols, rows, lines, seq: n + 1, cursor: [below(cols), below(rows)], cursorStyle: below(6),
      flags: 0x0c | (n % 5 === 0 || n % 2 === 0 ? 1 : 0) | (n % 7 === 3 ? 0x80 : 0),
    }));
  }
  return out;
}

export function pixels(only = ""): Record<string, unknown> {
  const real = devicePixelRatio;
  const frames: Record<string, Uint8Array[]> = { pictures: pictures() };
  for (const [kind, data] of Object.entries(kinds)) frames[kind] = split(data).slice(-3);
  const result: Record<string, unknown> = {};
  for (const [dpr, options] of [
    [2, {}], [1, { fontSize: 14, lineHeight: 1.04 }], [1.5, { theme: NEW.PARETO_LIGHT, minimumContrastRatio: 4.5 }],
    [2, { allowTransparency: true, fontSize: 11, fontFamily: "Courier" }], [2, { theme: { ...NEW.PARETO_DARK, selectionForeground: "#ff0000" } }],
  ] as [number, NEW.ClackTermSurfaceOptions][]) {
    const label = `${dpr}x ${JSON.stringify(options).slice(0, 60)}`;
    if (!label.includes(only)) continue;
    Object.defineProperty(window, "devicePixelRatio", { value: dpr, configurable: true });
    for (const [kind, list] of Object.entries(frames)) {
      const shots: Uint8ClampedArray[][] = [];
      for (const lib of Object.values(libs)) {
        const term = surface(lib, options);
        const mine: Uint8ClampedArray[] = [];
        list.forEach((frame, n) => {
          term.applyFrame(frame);
          if (n % 6 === 4) term.selectAll();
          (term as unknown as { paint(): void }).paint();
          const { canvas } = term;
          mine.push(canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data);
        });
        term.dispose();
        shots.push(mine);
      }
      let different = 0;
      let most = 0;
      let first = "";
      shots[0]!.forEach((a, n) => {
        const b = shots[1]![n]!;
        for (let i = 0; i < a.length; i++) {
          if (a[i] === b[i]) continue;
          different++;
          most = Math.max(most, Math.abs(a[i]! - b[i]!));
          first ||= `frame ${n} at ${i / 4}`;
        }
      });
      result[`${label} ${kind}`] = different === 0 ? "same" : `${different} values differ, by up to ${most}, first ${first}`;
    }
  }
  Object.defineProperty(window, "devicePixelRatio", { value: real, configurable: true });
  return result;
}

Object.assign(globalThis, { bench, pixels, pictures, split, kinds, libs, surface });
