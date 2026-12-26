/** Drives a real ClackTermSurface in a browser; DOM events here are scripted. */
import { ATTRS, ClackTermSurface, PARETO_LIGHT, type ClackTermSurfaceOptions } from "../../src/index.ts";
import { encodeFrame, type FrameSpec, type RowSpec } from "../encode-frame.ts";

const failures: string[] = [];
let checks = 0;
function equal(actual: unknown, expected: unknown, label: string): void {
  checks++;
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) failures.push(`${label}: got ${a}, expected ${e}`);
}
const settle = (ms = 80): Promise<void> => new Promise((done) => setTimeout(done, ms));

const log: string[] = [];
const options: ClackTermSurfaceOptions = {
  fontSize: 14, lineHeight: 1.04, minimumContrastRatio: 1.2, macOptionIsMeta: true, isMac: true,
  rightClickSelectsWord: true, ariaLabel: "Test terminal",
  onData: (d) => log.push(`data:${d}`),
  onResize: (c, r) => log.push(`resize:${c}x${r}`),
  onScroll: (n) => log.push(`scroll:${n}`),
  onSnapBottom: () => log.push("snap"),
  onLinkClick: (u) => log.push(`link:${u}`),
  onTitleChange: (t) => log.push(`title:${t}`),
  onBell: () => log.push("bell"),
  onFrameGap: (a, b) => log.push(`gap:${a}/${b}`),
  resolveHyperlink: (row, col) => `https://osc8.test/${row}/${col}`,
};
const take = (): string[] => log.splice(0);

const rgb = (n: number): number => 0x02000000 | n;
const pal = (n: number): number => 0x01000000 | n;

function lines(): RowSpec[] {
  return [
    { row: 0, runs: [
      { col: 0, text: "hello world ", fg: pal(2) }, { col: 12, text: "bold", attrs: ATTRS.BOLD },
      { col: 17, text: "italic", attrs: ATTRS.ITALIC }, { col: 24, text: "dim", attrs: ATTRS.DIM },
      { col: 28, text: "inverse", attrs: ATTRS.INVERSE }, { col: 36, text: "strike", attrs: ATTRS.STRIKETHROUGH },
    ] },
    { row: 1, runs: [
      { col: 0, text: "single", attrs: ATTRS.UNDERLINE }, { col: 7, text: "double", attrs: ATTRS.DOUBLE_UNDERLINE },
      { col: 14, text: "curly", attrs: ATTRS.CURLY_UNDERLINE, fg: pal(1) }, { col: 20, text: "osc8", attrs: ATTRS.HAS_HYPERLINK },
    ] },
    { row: 2, runs: [{ col: 0, text: "visit https://example.com/a now" }] },
    { row: 3, runs: [
      { col: 0, cells: 2, text: "漢" }, { col: 2, cells: 2, text: "字" }, { col: 4, text: "|" },
      { col: 5, cells: 2, text: "👩‍💻" }, { col: 7, text: "| ● → ⏺ ✓ ❯ |" },
    ] },
    { row: 4, runs: [{ col: 0, text: "┌──┬──┐ ╔══╦══╗ ╭──╮ ┏━┳━┓ ╒═╤═╕ ╓─╥─╖ ┄┄┄┄ ╱╲╳" }] },
    { row: 5, runs: [{ col: 0, text: "│  │  │ ║  ║  ║ │  │ ┃ ┃ ┃ │ │ │ ║ ║ ║ ┅┅┅┅ ╲╱╳" }] },
    { row: 6, runs: [{ col: 0, text: "├──┼──┤ ╠══╬══╣ │  │ ┣━╋━┫ ╞═╪═╡ ╟─╫─╢ ┆┇┊┋ " }] },
    { row: 7, runs: [{ col: 0, text: "└──┴──┘ ╚══╩══╝ ╰──╯ ┗━┻━┛ ╘═╧═╛ ╙─╨─╜ ╎╏ " }] },
    { row: 8, runs: [{ col: 0, text: "▁▂▃▄▅▆▇█▉▊▋▌▍▎▏ ▐ ░▒▓ ▔▕ ▖▗▘▙▚▛▜▝▞▟ ⠁⠃⠇⡇⣇⣧⣷⣿  " }] },
    { row: 9, runs: [
      { col: 0, text: "████████", fg: rgb(0x336699) }, { col: 8, text: "  rgb  ", bg: rgb(0x663399) },
      { col: 15, text: " pal ", bg: pal(208), fg: pal(16) },
    ] },
    { row: 10, runs: [{ col: 0, text: "████████", fg: rgb(0x336699) }] },
  ];
}
const base: FrameSpec = { cols: 60, rows: 14, cursor: [2, 12], scrollback: 100, seq: 1, title: "demo", lines: lines() };

async function run(): Promise<void> {
  const term = new ClackTermSurface(document.getElementById("term")!, options);
  equal(take(), [], "constructor makes no callbacks");
  const size = term.fit()!;
  const m = term.getCellMetrics();
  equal(size.cols, Math.floor((innerWidth * m.dpr) / m.width), "cols are whole cells");
  equal(size.rows, Math.floor((420 * m.dpr) / m.height), "rows are whole cells");
  equal(take(), [`resize:${size.cols}x${size.rows}`], "fit reports once");
  await settle();
  equal(take(), [], "an unchanged fit stays quiet");

  const ctx = term.canvas.getContext("2d")!;
  const pixel = (x: number, y: number): number[] => [...ctx.getImageData(x, y, 1, 1).data];
  const cell = (col: number, row: number, fx = 0.5, fy = 0.5): number[] =>
    pixel(Math.floor((col + fx) * m.width), Math.floor((row + fy) * m.height));

  term.applyFrame(encodeFrame(base));
  equal(cell(0, 9), [0x33, 0x66, 0x99, 255], "a full snapshot paints synchronously");
  equal(take(), ["title:demo"], "title callback");
  equal(term.getVisibleLines()[2], "visit https://example.com/a now", "visible text");
  equal(term.getVisibleLines()[3]!.startsWith("漢字|👩‍💻|"), true, "wide text");
  const seams = [...ctx.getImageData(0, 9 * m.height, 8 * m.width, 2 * m.height).data];
  equal(seams.every((v, i) => v === [0x33, 0x66, 0x99, 255][i % 4]), true, "blocks join without seams");

  const pal208 = [...ctx.getImageData(15 * m.width, 9 * m.height, 5 * m.width, m.height).data];
  const dark = pal208.some((_, i) => i % 4 === 0 && pal208[i]! + pal208[i + 1]! + pal208[i + 2]! < 90);
  equal([cell(15, 9), dark], [[0xff, 0x87, 0, 255], true], "palette text on palette background");

  // Fractional pixel ratios keep whole-pixel cells.
  const realDpr = devicePixelRatio;
  for (const dpr of [1.5, 2, 1.25]) {
    Object.defineProperty(window, "devicePixelRatio", { value: dpr, configurable: true });
    term.fit();
    const cm = term.getCellMetrics();
    equal([cm.dpr, Number.isInteger(cm.width), Number.isInteger(cm.height)], [dpr, true, true], `metrics at ${dpr}x`);
    equal(term.canvas.width, Math.round(term.element.clientWidth * dpr), `canvas width at ${dpr}x`);
    const data = ctx.getImageData(0, 9 * cm.height, 8 * cm.width, 2 * cm.height).data;
    equal(data.every((v, i) => v === [0x33, 0x66, 0x99, 255][i % 4]), true, `no seams at ${dpr}x`);
  }
  Object.defineProperty(window, "devicePixelRatio", { value: realDpr, configurable: true });
  term.fit();
  take();

  // Mouse helpers in CSS pixels.
  const rect = term.element.getBoundingClientRect();
  const at = (col: number, row: number) => ({
    clientX: rect.left + (col * m.width) / m.dpr, clientY: rect.top + ((row + 0.5) * m.height) / m.dpr,
  });
  const fire = (type: string, col: number, row: number, init: MouseEventInit = {}): void => {
    const target = type === "mousedown" || type === "contextmenu" ? term.element : term.canvas;
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...at(col, row), ...init }));
  };
  const drag = (a: [number, number], b: [number, number], init: MouseEventInit = {}): void => {
    fire("mousedown", ...a, init);
    fire("mousemove", ...b, init);
    fire("mouseup", ...b, init);
  };
  const click = (col: number, row: number, init: MouseEventInit = {}): void => {
    fire("mousedown", col, row, init);
    fire("mouseup", col, row, init);
  };

  drag([0, 0], [5, 0]);
  equal(term.getSelection(), "hello", "drag select");
  drag([5, 2], [3, 0]);
  equal(term.getSelection().split("\n").length, 3, "backwards multi-line drag");
  click(7.5, 0, { detail: 2 });
  equal(term.getSelection(), "world", "double-click word");
  click(7.5, 2, { detail: 3 });
  equal(term.getSelection(), "visit https://example.com/a now", "triple-click line");
  click(30, 11);
  equal(term.getSelection(), "", "click clears");
  fire("contextmenu", 1, 0, { button: 2 });
  equal(term.getSelection(), "hello", "right-click word");
  const clipboard = new DataTransfer();
  term.textarea.dispatchEvent(new ClipboardEvent("copy", { clipboardData: clipboard, cancelable: true }));
  equal(clipboard.getData("text/plain"), "hello", "copy event");
  take();

  click(10.5, 2);
  await settle(0);
  equal(take(), ["link:https://example.com/a"], "URL click");
  click(21.5, 1);
  await settle(0);
  equal(take(), ["link:https://osc8.test/1/21"], "OSC 8 click");

  // Keyboard and paste.
  const key = (k: string, init: KeyboardEventInit = {}): void =>
    void term.textarea.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
  key("a");
  key("c", { ctrlKey: true });
  key("ƒ", { altKey: true, code: "KeyF" });
  key("PageUp", { shiftKey: true });
  equal(take(), ["data:a", "data:\x03", "data:\x1bf", "scroll:13"], "keys");
  term.textarea.dispatchEvent(new CompositionEvent("compositionstart"));
  key("n");
  term.textarea.dispatchEvent(new CompositionEvent("compositionend", { data: "日本" }));
  equal(take(), ["data:日本"], "IME commit");
  term.paste("x\ny");
  equal(take(), ["data:x\ry"], "plain paste");

  // Mouse-tracking application, alternate screen, bracketed paste.
  term.applyFrame(encodeFrame({ ...base, title: undefined, flags: 0x1f, mouse: 0x13, seq: 2, extra: 2 }));
  equal(take(), ["bell"], "bell");
  click(3.5, 0);
  equal(take(), ["data:\x1b[<0;4;1M", "data:\x1b[<0;4;1m"], "click reaches the application");
  drag([0, 0], [5, 0]);
  equal([term.getSelection(), take()], ["hello", []], "drag selects over the application");
  const wheel = (deltaY: number, init: WheelEventInit = {}): void =>
    void term.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true, ...at(0.5, 0), ...init }));
  const lineCss = m.height / m.dpr;
  wheel(-lineCss * 2.01);
  equal(take(), ["data:\x1b[<64;1;1M", "data:\x1b[<64;1;1M"], "wheel reports");
  wheel(lineCss * 1.01, { altKey: true });
  equal(take(), ["scroll:-1"], "Option keeps the wheel local");
  term.paste("x\ny");
  equal(take(), ["data:\x1b[200~x\ny\x1b[201~"], "bracketed paste");
  term.setDisableStdin(true);
  wheel(-lineCss * 0.6);
  wheel(-lineCss * 0.6);
  key("a");
  equal(take(), ["scroll:1"], "disabled stdin still scrolls, fractions accumulate");
  term.setDisableStdin(false);

  // Primary-screen app with SGR click tracking (no alt screen): clicks reach the app, wheel scrolls local history.
  term.applyFrame(encodeFrame({ ...base, title: undefined, flags: 0x1d, mouse: 0x13, seq: 3 }));
  click(3.5, 0);
  wheel(-lineCss * 2.01);
  equal(take(), ["data:\x1b[<0;4;1M", "data:\x1b[<0;4;1m", "scroll:2"], "primary screen click reports, wheel scrolls");

  // Selection follows its text while scrolling, and clears when overwritten.
  term.applyFrame(encodeFrame({ ...base, seq: 3 }));
  drag([0, 0], [5, 0]);
  const shifted = lines().map((l) => ({ ...l, row: l.row + 2 }));
  term.applyFrame(encodeFrame({ ...base, flags: 0x05, offset: 2, seq: 4, lines: shifted }));
  equal(term.getSelection(), "hello", "selection survives scrolling");
  equal(term.getSelectionRange()?.start.line, 100, "selection is anchored to its line");
  const badge = term.element.querySelector("button")!;
  equal(getComputedStyle(badge).display, "block", "badge shows while scrolled up");
  take();
  badge.click();
  equal([take(), getComputedStyle(badge).display], [["snap"], "none"], "badge snaps to bottom");
  term.applyFrame(encodeFrame({ ...base, title: undefined, flags: 0x0c, seq: 6, lines: [{ row: 0, runs: [{ col: 0, text: "HELLO" }] }] }));
  equal(take(), ["gap:5/6"], "missed frame is reported");
  term.applyFrame(encodeFrame({ ...base, seq: 7, lines: [{ row: 0, runs: [{ col: 0, text: "changed" }] }] }));
  equal(term.getSelection(), "", "overwritten selection clears");
  term.applyFrame(encodeFrame({ ...base, flags: 0x0c, seq: 6 }));
  equal(term.getVisibleLines()[0], "changed", "stale delta is dropped");

  // Pause releases the backing store; resume repaints at once.
  term.setPaused(true);
  term.applyFrame(encodeFrame({ ...base, seq: 8 }));
  equal([term.canvas.width, term.canvas.height], [0, 0], "paused canvas is 0x0");
  term.setPaused(false);
  equal(cell(0, 9), [0x33, 0x66, 0x99, 255], "resume repaints synchronously");

  term.setFont({ fontSize: 20 });
  equal(term.getCellMetrics().width > m.width, true, "font change remeasures");
  equal(take().some((l) => l.startsWith("resize:")), true, "font change refits");
  term.setFont({ fontSize: 14 });
  term.setTheme(PARETO_LIGHT);
  await settle();
  equal(cell(50, 12), [255, 255, 255, 255], "theme change repaints");
  term.setTheme({ ...PARETO_LIGHT, background: "#0e1116", foreground: "#dce3ec", cursor: "#b9ddff", selectionBackground: "#8fb4ff66" });
  term.focus();
  term.applyFrame(encodeFrame({ ...base, flags: 0x05, offset: 1, seq: 9 }));
  drag([3, 0], [20, 2]);

  // Transparency, and full cleanup.
  const spare = document.createElement("div");
  spare.style.cssText = "width:200px;height:50px";
  document.body.append(spare);
  const gone = new ClackTermSurface(spare, options);
  gone.dispose();
  equal([spare.childElementCount, gone.canvas.width], [0, 0], "dispose removes everything");
  spare.remove();
  const glass = new ClackTermSurface(document.getElementById("glass")!, { allowTransparency: true, fontSize: 14 });
  glass.fit();
  glass.applyFrame(encodeFrame({ cols: 40, rows: 3, cursor: [0, 2], lines: [{ row: 0, runs: [{ col: 0, text: "glass shows through" }] }] }));
  equal([...glass.canvas.getContext("2d")!.getImageData(300, 60, 1, 1).data], [0, 0, 0, 0], "transparent background");
  await settle();
}

run()
  .catch((error: unknown) => failures.push(String(error instanceof Error ? error.stack : error)))
  .finally(() => {
    const summary = failures.length ? `FAIL\n${failures.join("\n")}` : `PASS ${checks} checks`;
    document.title = summary.split("\n")[0]!;
    document.getElementById("results")!.textContent = summary;
  });
