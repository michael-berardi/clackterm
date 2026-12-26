/** The window of ClackTerm: tabs, split panes, find, themes. The engine and the shells are native. */

import {
  ClackTermSurface, THEMES, decodeFrame, parseColor,
  type DecodedFrame, type ThemeName,
} from "../../../web/src/index.ts";
import { glassOpacity, neighbour, quotePaths, savedOpacity, type Direction } from "./logic.ts";

interface Bezel {
  invoke(command: string, payload?: unknown): Promise<any>;
  on(event: string, handler: (detail: any) => void): void;
  window: { setTitle(title: string): Promise<unknown> };
  clipboard: { read(): Promise<string>; write(text: string): Promise<unknown> };
}
interface Info { id: string; title: string; cwd: string; process: string }
interface Match { line: number; col: number; endLine: number; endCol: number }

const bezel = (window as unknown as { bezel: Bezel }).bezel;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const THEME_NAMES: Record<ThemeName, string> = {
  "pareto-dark": "Pareto Dark",
  "pareto-light": "Pareto Light",
  "ghost-dark": "Ghost Dark",
  "solarized-dark": "Solarized Dark",
};
const FONT_SIZE = { normal: 13, min: 8, max: 32 };
const QUICK_EXIT_MS = 1500;

const native = (command: string, payload: object = {}): Promise<any> =>
  bezel.invoke(`native.term.${command}`, payload);

function element(tag: string, className = "", text = ""): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

let toastTimer = 0;
function toast(message: string): void {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($("toast").hidden = true), 5000);
}

const problem = (error: unknown): void => toast(error instanceof Error ? error.message : String(error));

// ------------------------------------------------------------ preferences

const saved = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const save = (key: string, value: string): void => {
  try { localStorage.setItem(key, value); } catch { /* a private window keeps nothing */ }
};

const savedTheme = saved("theme") ?? "";
let themeName: ThemeName = savedTheme in THEMES ? (savedTheme as ThemeName) : "pareto-dark";
/** Percent, each theme its own: what reads well over a desktop differs. */
let opacity = 100;
let fontSize = Number(saved("fontSize")) || FONT_SIZE.normal;

// ------------------------------------------------------------------ panes

class Pane {
  id = "";
  info: Info | null = null;
  title = "";
  readonly element = element("div", "pane");
  readonly marks = element("div", "marks");
  /** Where the viewport is in the history; only there while scrolled up. */
  private readonly thumb = element("div", "thumb");
  readonly surface: ClackTermSurface;
  tab: Tab;
  closed = false;
  private early: string[] = [];
  private scrollBy = 0;
  private infoTimer = 0;

  constructor(tab: Tab) {
    this.tab = tab;
    const host = element("div", "host");
    this.element.append(host);
    this.surface = new ClackTermSurface(host, {
      theme: THEMES[themeName],
      allowTransparency: true,
      fontSize,
      lineHeight: 1.1,
      minimumContrastRatio: 1,
      macOptionClickForcesSelection: true,
      onData: (data) => this.write(data),
      onResize: (cols, rows) => this.send("resize", { cols, rows }),
      onScroll: (lines) => this.scroll(lines),
      onSnapBottom: () => this.snap(),
      onLinkClick: (url) => {
        bezel.invoke("bezel.opener.openUrl", { url }).catch(problem);
      },
      resolveHyperlink: (row, col) => native("hyperlink_at", { id: this.id, row, col }),
      onPasteRefused: (refusal) =>
        toast(refusal.reason === "oversize" ? "Not pasted: more than 1 MB of text." : "Not pasted: the text has control characters."),
      onTitleChange: (title) => {
        this.title = title;
        showTitles();
      },
      onBell: () => {
        if (this.tab !== current || document.hidden) this.tab.button.toggleAttribute("data-bell", true);
      },
      onFrameGap: () => this.send("snapshot"),
    });
    const pill = host.querySelector<HTMLElement>(".clackterm-jump");
    if (pill) {
      pill.textContent = "↓ Snap to bottom";
      pill.title = "⌘↓";
    }
    host.firstElementChild!.append(this.marks);
    this.thumb.hidden = true;
    this.thumb.onpointerdown = (e) => this.dragThumb(e);
    this.element.append(this.thumb);
    this.element.addEventListener("focusin", () => this.tab.activate(this));
  }

  /** After the pane is in the page, so that the shell starts in its real size. */
  async start(cwd: string): Promise<void> {
    const size = this.surface.fit() ?? { cols: 80, rows: 24 };
    try {
      const info: Info = await native("create", { cwd, ...size });
      this.id = info.id;
      this.info = info;
    } catch (error) {
      this.notice(`The shell did not start: ${error instanceof Error ? error.message : error}`, cwd);
      return;
    }
    if (this.closed) {
      native("close", { id: this.id }).catch(problem);
      return;
    }
    panes.set(this.id, this);
    for (const frame of strays.get(this.id) ?? []) this.show(frame);
    strays.delete(this.id);
    const now = this.surface.fit();
    if (now && (now.cols !== size.cols || now.rows !== size.rows)) this.send("resize", now);
    if (this.tab !== current || document.hidden) this.send("visible", { visible: false });
    this.early.splice(0).forEach((data) => this.write(data));
    showTitles();
  }

  send(command: string, payload: object = {}): void {
    if (!this.id || this.closed) return;
    native(command, { id: this.id, ...payload }).catch((error) => {
      if (!this.closed) problem(error);
    });
  }

  write(data: string): void {
    if (this.id) this.send("write", { data });
    else this.early.push(data);
  }

  /** Wheel events come faster than frames; one call each frame is enough. */
  private scroll(lines: number): void {
    if (this.scrollBy === 0) {
      requestAnimationFrame(() => {
        if (this.scrollBy !== 0) this.send("scroll", { delta: this.scrollBy });
        this.scrollBy = 0;
      });
    }
    this.scrollBy += lines;
  }

  snap(): void {
    this.scrollBy = 0;
    this.send("snap_bottom");
  }

  show(frame: DecodedFrame): void {
    this.surface.applyFrame(frame);
    this.placeThumb();
    if (finder.pane === this) finder.frameChanged();
    if (this.tab === current) this.learn();
  }

  private placeThumb(): void {
    const { rows, scrollbackLen, viewportOffset } = this.surface.getViewportState();
    this.thumb.hidden = viewportOffset === 0;
    if (this.thumb.hidden) return;
    const part = Math.max(0.06, rows / (rows + scrollbackLen));
    this.thumb.style.height = `${part * 100}%`;
    this.thumb.style.top = `${(1 - part) * (1 - viewportOffset / scrollbackLen) * 100}%`;
  }

  private dragThumb(start: PointerEvent): void {
    start.preventDefault();
    const { scrollbackLen, viewportOffset } = this.surface.getViewportState();
    const room = this.element.clientHeight - this.thumb.offsetHeight;
    this.thumb.setPointerCapture(start.pointerId);
    this.thumb.onpointermove = (e) => {
      const offset = viewportOffset - Math.round(((e.clientY - start.clientY) / room) * scrollbackLen);
      this.send("scroll", { offset: Math.min(scrollbackLen, Math.max(0, offset)) });
    };
    this.thumb.onpointerup = this.thumb.onpointercancel = () => (this.thumb.onpointermove = null);
  }

  /** Folder and program for the title, a moment after the output has settled. */
  private learn(): void {
    clearTimeout(this.infoTimer);
    this.infoTimer = window.setTimeout(() => void refreshInfo().then(showTitles, () => {}), 250);
  }

  notice(message: string, cwd: string): void {
    const bar = element("div", "notice");
    const again = element("button", "", "Open a new shell") as HTMLButtonElement;
    again.type = "button";
    again.onclick = () => {
      const fresh = new Pane(this.tab);
      this.element.replaceWith(fresh.element);
      this.tab.panes[this.tab.panes.indexOf(this)] = fresh;
      this.dispose();
      this.tab.activate(fresh);
      void fresh.start(cwd);
      fresh.surface.focus();
    };
    bar.append(element("span", "", message), again);
    this.element.append(bar);
  }

  dispose(): void {
    this.closed = true;
    clearTimeout(this.infoTimer);
    if (finder.pane === this) finder.close();
    panes.delete(this.id);
    this.surface.dispose();
    this.element.remove();
  }
}

const panes = new Map<string, Pane>();
/** Frames can come before the answer that names their terminal. */
const strays = new Map<string, DecodedFrame[]>();

async function refreshInfo(): Promise<void> {
  for (const info of (await native("list")) as Info[]) {
    const pane = panes.get(info.id);
    if (pane) pane.info = info;
  }
}

// ------------------------------------------------------------------- tabs

class Tab {
  readonly page = element("div", "page");
  readonly button = element("div", "tab");
  private readonly name = element("button", "name") as HTMLButtonElement;
  panes: Pane[] = [];
  active!: Pane;

  constructor(cwd: string) {
    this.button.setAttribute("role", "presentation");
    this.name.type = "button";
    this.name.setAttribute("role", "tab");
    this.name.onclick = () => select(this);
    const shut = element("button", "shut") as HTMLButtonElement;
    shut.type = "button";
    shut.setAttribute("aria-label", "Close tab");
    shut.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg>';
    shut.onclick = () => [...this.panes].forEach((pane) => this.close(pane));
    this.button.append(this.name, shut);
    this.button.onauxclick = (e) => {
      if (e.button === 1) shut.click();
    };
    const pane = new Pane(this);
    this.panes.push(pane);
    this.page.append(pane.element);
    this.activate(pane);
    $("tabs").append(this.button);
    $("stage").append(this.page);
    tabs.push(this);
    select(this);
    void pane.start(cwd);
  }

  activate(pane: Pane): void {
    if (this.active === pane) return;
    this.active?.element.removeAttribute("data-active");
    this.active = pane;
    pane.element.setAttribute("data-active", "");
    if (finder.pane && finder.pane !== pane) finder.close(false);
    showTitles();
  }

  /** The new pane takes half of the active one. */
  split(down: boolean, cwd: string): void {
    const old = this.active;
    const pane = new Pane(this);
    const box = element("div", down ? "split down" : "split");
    box.style.flex = old.element.style.flex;
    const divider = element("div", "divider");
    divider.setAttribute("role", "separator");
    divider.setAttribute("aria-orientation", down ? "horizontal" : "vertical");
    divider.onpointerdown = (e) => dragDivider(e, divider, box, down);
    divider.ondblclick = () => share(divider, 0.5);
    // WebKit takes the focus from what moves in the page without a blur event, and the cursor would stay solid.
    old.surface.textarea.blur();
    old.element.replaceWith(box);
    box.append(old.element, divider, pane.element);
    share(divider, 0.5);
    this.panes.splice(this.panes.indexOf(old) + 1, 0, pane);
    this.activate(pane);
    void pane.start(cwd);
    pane.surface.focus();
  }

  close(pane: Pane, tell = true): void {
    const at = this.panes.indexOf(pane);
    if (at < 0) return;
    if (tell) pane.send("close");
    this.panes.splice(at, 1);
    const box = pane.element.parentElement!;
    pane.dispose();
    if (this.panes.length === 0) {
      this.end();
      return;
    }
    // What is left of the split takes its place.
    const rest = [...box.children].find((c) => !c.classList.contains("divider")) as HTMLElement;
    rest.style.flex = box.style.flex;
    const focused = rest.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    focused?.blur();
    box.replaceWith(rest);
    focused?.focus();
    if (this.active === pane) {
      this.activate(this.panes[Math.max(0, at - 1)]!);
      if (current === this) this.active.surface.focus();
    }
  }

  private end(): void {
    const at = tabs.indexOf(this);
    tabs.splice(at, 1);
    this.button.remove();
    this.page.remove();
    if (tabs.length === 0) void bezel.invoke("bezel.window.destroy").catch(problem);
    else if (current === this) select(tabs[Math.min(at, tabs.length - 1)]!);
  }

  label(): string {
    const { title, info } = this.active;
    if (title) return title;
    if (!info) return "Shell";
    const folder = info.cwd.replace(/^\/Users\/[^/]+$/, "~").replace(/^.*\/(?=.)/, "");
    return folder ? `${folder} — ${info.process}` : info.process;
  }

  showLabel(): void {
    const label = this.label();
    if (this.name.textContent !== label) {
      this.name.textContent = label;
      this.name.title = label;
    }
  }

  setShown(shown: boolean): void {
    this.page.hidden = !shown;
    this.button.toggleAttribute("data-active", shown);
    this.name.setAttribute("aria-selected", String(shown));
    if (shown) this.button.removeAttribute("data-bell");
    for (const pane of this.panes) {
      pane.surface.setPaused(!shown);
      pane.send("visible", { visible: shown && !document.hidden });
    }
  }
}

const tabs: Tab[] = [];
let current: Tab | null = null;

function select(tab: Tab): void {
  if (current !== tab) {
    current?.setShown(false);
    if (finder.pane) finder.close(false);
    current = tab;
    tab.setShown(true);
    // A tab that comes to the front shows its live end.
    tab.active.snap();
    tab.button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  showTitles();
  tab.active.surface.focus();
}

let shownTitle = "";
function showTitles(): void {
  tabs.forEach((tab) => tab.showLabel());
  const title = current?.label() ?? "ClackTerm";
  if (title !== shownTitle) {
    shownTitle = title;
    void bezel.window.setTitle(title).catch(() => {});
  }
}

function share(divider: HTMLElement, part: number): void {
  (divider.previousElementSibling as HTMLElement).style.flex = `${part} 1 0`;
  (divider.nextElementSibling as HTMLElement).style.flex = `${1 - part} 1 0`;
}

function dragDivider(start: PointerEvent, divider: HTMLElement, box: HTMLElement, down: boolean): void {
  start.preventDefault();
  divider.setPointerCapture(start.pointerId);
  divider.onpointermove = (e) => {
    const r = box.getBoundingClientRect();
    const part = down ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    share(divider, Math.min(0.9, Math.max(0.1, part)));
  };
  divider.onpointerup = divider.onpointercancel = () => (divider.onpointermove = null);
}

// ------------------------------------------------------------------- find

const finder = {
  pane: null as Pane | null,
  matches: [] as Match[],
  total: 0,
  at: -1,
  timer: 0,
  serial: 0,

  open(): void {
    if (!current) return;
    this.pane = current.active;
    this.pane.element.append($("find"));
    $("find").hidden = false;
    const query = $<HTMLInputElement>("query");
    const selected = this.pane.surface.getSelection();
    if (selected && !selected.includes("\n")) query.value = selected;
    query.focus();
    query.select();
    void this.search(true);
  },

  close(focus = true): void {
    const pane = this.pane;
    this.pane = null;
    this.matches = [];
    this.at = -1;
    clearTimeout(this.timer);
    $("find").hidden = true;
    document.body.append($("find"));
    pane?.marks.replaceChildren();
    if (focus && pane && !pane.closed) pane.surface.focus();
  },

  /** `jump`: go to the newest match. Otherwise stay near the one that is shown. */
  async search(jump: boolean): Promise<void> {
    const pane = this.pane;
    if (!pane) return;
    const query = $<HTMLInputElement>("query").value;
    const serial = ++this.serial;
    let found = { total: 0, matches: [] as number[][] };
    if (query) {
      const caseSensitive = $("case").getAttribute("aria-pressed") === "true";
      try {
        found = await native("search", { id: pane.id, query, caseSensitive });
      } catch (error) {
        problem(error);
      }
    }
    if (serial !== this.serial || this.pane !== pane) return;
    const before = this.matches[this.at];
    this.total = found.total;
    this.matches = found.matches.map(([line, col, endLine, endCol]) => ({ line: line!, col: col!, endLine: endLine!, endCol: endCol! }));
    if (jump || !before) this.at = this.matches.length - 1;
    else this.at = Math.max(0, this.matches.findLastIndex((m) => m.line < before.line || (m.line === before.line && m.col <= before.col)));
    if (this.matches.length === 0) this.at = -1;
    if (jump) this.reveal();
    this.draw();
  },

  step(by: number): void {
    const n = this.matches.length;
    if (n === 0) return;
    this.at = (this.at + by + n) % n;
    this.reveal();
    this.draw();
  },

  reveal(): void {
    const match = this.matches[this.at];
    if (!match || !this.pane) return;
    const { rows, scrollbackLen, viewportOffset } = this.pane.surface.getViewportState();
    const top = scrollbackLen - viewportOffset;
    if (match.line >= top && match.endLine < top + rows) return;
    const offset = Math.max(0, scrollbackLen - Math.max(0, match.line - Math.floor(rows / 2)));
    this.pane.send("scroll", { offset });
  },

  /** Lines move when there is output, so the matches are looked up again. */
  frameChanged(): void {
    this.draw();
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.search(false), 200);
  },

  draw(): void {
    if (!this.pane) return;
    const { rows, cols, scrollbackLen, viewportOffset } = this.pane.surface.getViewportState();
    const { width, height, dpr } = this.pane.surface.getCellMetrics();
    const top = scrollbackLen - viewportOffset;
    const marks: HTMLElement[] = [];
    this.matches.forEach((m, i) => {
      for (let line = Math.max(m.line, top); line <= Math.min(m.endLine, top + rows - 1); line++) {
        const from = line === m.line ? m.col : 0;
        const to = line === m.endLine ? m.endCol : cols;
        const mark = element("i", i === this.at ? "at" : "");
        mark.style.left = `${(from * width) / dpr}px`;
        mark.style.width = `${((to - from) * width) / dpr}px`;
        mark.style.top = `${((line - top) * height) / dpr}px`;
        mark.style.height = `${height / dpr}px`;
        marks.push(mark);
      }
    });
    this.pane.marks.replaceChildren(...marks);
    const query = $<HTMLInputElement>("query").value;
    const index = this.total - this.matches.length + this.at + 1;
    $("count").textContent = !query ? "" : this.total === 0 ? "No results" : `${index.toLocaleString("en")} of ${this.total.toLocaleString("en")}`;
  },
};

// ------------------------------------------------------------- appearance

const rgbOf = (color: string): number => parseColor(color)!.rgb;

function applyTheme(name: ThemeName): void {
  themeName = name;
  save("theme", name);
  const theme = THEMES[name];
  const background = rgbOf(theme.background!);
  const foreground = rgbOf(theme.foreground!);
  const parts = (n: number): number[] => [n >> 16, (n >> 8) & 255, n & 255];
  const [r, g, b] = parts(background);
  const dark = r! * 0.299 + g! * 0.587 + b! * 0.114 < 128;
  const root = document.documentElement;
  root.style.setProperty("--bg", theme.background!);
  root.style.setProperty("--fg", theme.foreground!);
  root.style.setProperty("--accent", theme.blue!);
  root.style.colorScheme = root.dataset.tone = dark ? "dark" : "light";
  for (const tab of tabs) for (const pane of tab.panes) pane.surface.setTheme(theme);
  native("set_theme", { background: parts(background), foreground: parts(foreground), dark }).catch(problem);
  bezel.invoke("bezel.window.setTheme", { value: dark ? "dark" : "light" }).catch(() => {});
  setOpacity(savedOpacity(saved(`opacity:${name}`)) ?? glassOpacity(background, foreground));
}

function setOpacity(percent: number): void {
  opacity = percent;
  document.documentElement.style.setProperty("--glass", `${percent}%`);
  showLooks();
}

function zoom(size: number): void {
  fontSize = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, size));
  save("fontSize", String(fontSize));
  for (const tab of tabs) for (const pane of tab.panes) pane.surface.setFont({ fontSize });
  showLooks();
}

function buildLooks(): void {
  for (const [name, label] of Object.entries(THEME_NAMES) as [ThemeName, string][]) {
    const theme = THEMES[name];
    const button = element("button", "theme") as HTMLButtonElement;
    button.type = "button";
    button.dataset.theme = name;
    const sample = element("span", "sample");
    sample.style.background = theme.background!;
    // Three lines of a terminal: colour and width of each word.
    const lines: [string, number][][] = [
      [[theme.green!, 10], [theme.blue!, 26]],
      [[theme.foreground!, 38], [theme.yellow!, 16]],
      [[theme.magenta!, 18], [theme.foreground!, 24]],
    ];
    for (const words of lines) {
      const line = element("span");
      for (const [color, width] of words) {
        const word = element("b");
        word.style.background = color;
        word.style.width = `${width}px`;
        line.append(word);
      }
      sample.append(line);
    }
    button.append(sample, label);
    button.onclick = () => applyTheme(name);
    $("themes").append(button);
  }
  $("less").onclick = () => zoom(fontSize - 1);
  $("more").onclick = () => zoom(fontSize + 1);
  $("opacity").oninput = () => {
    const percent = $<HTMLInputElement>("opacity").valueAsNumber;
    save(`opacity:${themeName}`, String(percent));
    setOpacity(percent);
  };
}

function showLooks(): void {
  for (const button of $("themes").querySelectorAll<HTMLElement>(".theme")) {
    button.setAttribute("aria-pressed", String(button.dataset.theme === themeName));
  }
  $<HTMLInputElement>("opacity").value = String(opacity);
  $("opacity").setAttribute("aria-valuetext", `${opacity}%`);
  $("opaque").textContent = `${opacity}%`;
  $("points").textContent = String(fontSize);
}

function openLooks(open: boolean): void {
  if ($("looks").hidden === !open) return;
  const focused = $("looks").contains(document.activeElement);
  $("looks").hidden = !open;
  $("look").setAttribute("aria-expanded", String(open));
  if (open) $("themes").querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  else if (focused) current?.active.surface.focus();
}

// ---------------------------------------------------------------- actions

/** The folder of the active shell, where a new one starts too. */
async function folder(): Promise<string> {
  await refreshInfo().catch(() => {});
  return current?.active.info?.cwd ?? "";
}

function cycle<T>(list: T[], from: T, by: number): T {
  return list[(list.indexOf(from) + by + list.length) % list.length]!;
}

async function run(action: string): Promise<void> {
  const tab = current;
  if (action.startsWith("theme:")) {
    const name = action.slice(6);
    if (name in THEMES) applyTheme(name as ThemeName);
    return;
  }
  if (action.startsWith("tab:")) {
    const n = Number(action.slice(4));
    // As in browsers: 9 is the last tab.
    const to = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1];
    if (to) select(to);
    return;
  }
  if (action === "settings") {
    openLooks($("looks").hidden);
    return;
  }
  if (action === "new-tab") {
    new Tab(await folder());
    return;
  }
  if (!tab) return;
  const pane = tab.active;
  const focus = (to: Pane): void => {
    if (to === pane) return;
    to.snap();
    to.surface.focus();
  };
  switch (action) {
    case "split-right": case "split-down":
      tab.split(action === "split-down", await folder());
      break;
    case "close": tab.close(pane); break;
    case "find": finder.open(); break;
    case "clear": pane.send("clear"); break;
    case "snap": pane.snap(); break;
    case "top": pane.send("scroll", { offset: pane.surface.getViewportState().scrollbackLen }); break;
    case "zoom-in": zoom(fontSize + 1); break;
    case "zoom-out": zoom(fontSize - 1); break;
    case "zoom-reset": zoom(FONT_SIZE.normal); break;
    case "next-tab": select(cycle(tabs, tab, 1)); break;
    case "previous-tab": select(cycle(tabs, tab, -1)); break;
    case "next-pane": focus(cycle(tab.panes, pane, 1)); break;
    case "previous-pane": focus(cycle(tab.panes, pane, -1)); break;
    case "left": case "right": case "up": case "down": {
      const boxes = tab.panes.map((p) => p.element.getBoundingClientRect());
      const to = neighbour(boxes, tab.panes.indexOf(pane), action as Direction);
      if (to >= 0) focus(tab.panes[to]!);
      break;
    }
  }
}

/** Copies lines that were never on screen too: the engine has them all. */
async function copy(pane: Pane): Promise<void> {
  const range = pane.surface.getSelectionRange();
  if (!range) return;
  let text = pane.surface.getSelection();
  if (!range.complete) {
    text = await native("get_range_text", {
      id: pane.id, startRow: range.start.line, startCol: range.start.col, endRow: range.end.line, endCol: range.end.col,
    });
  }
  await bezel.clipboard.write(text);
}

// Shortcuts of the menus come as `bezel:menu`. These are the ones that have no menu item.
function shortcut(e: KeyboardEvent): string {
  if (!e.metaKey || e.ctrlKey) return "";
  if (e.altKey) return e.key.startsWith("Arrow") ? e.key.slice(5).toLowerCase() : "";
  if (e.key === "=" || e.key === "+") return "zoom-in";
  if (e.shiftKey) return "";
  if (e.key === "ArrowDown") return "snap";
  if (e.key === "ArrowUp") return "top";
  return /^[1-9]$/.test(e.key) ? `tab:${e.key}` : "";
}

document.addEventListener("keydown", (e) => {
  const pane = current?.active;
  if (e.key === "Escape" && !$("looks").hidden) {
    openLooks(false);
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  const inTerminal = !!pane && e.target === pane.surface.textarea;
  if (inTerminal && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === "c" && pane.surface.getSelection()) {
    e.preventDefault();
    e.stopPropagation();
    copy(pane).catch(problem);
    return;
  }
  const action = shortcut(e);
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  run(action).catch(problem);
}, true);

// ------------------------------------------------------------------ start

bezel.on("terminal-frame", (bytes: ArrayBuffer) => {
  const frame = decodeFrame(bytes);
  const pane = panes.get(frame.sessionId);
  if (pane) pane.show(frame);
  else if (strays.size < 64) strays.set(frame.sessionId, [...(strays.get(frame.sessionId) ?? []), frame].slice(-64));
});
bezel.on("terminal-exit", ({ id, code, ranMs }: { id: string; code: number; ranMs: number }) => {
  const pane = panes.get(id);
  if (!pane) return;
  if (code !== 0 && ranMs < QUICK_EXIT_MS) {
    panes.delete(id);
    pane.id = "";
    pane.notice(`The shell ended right away with exit code ${code}.`, "");
  } else pane.tab.close(pane, false);
});
bezel.on("terminal-clipboard", ({ id, text }: { id: string; text: string }) => {
  if (panes.has(id)) bezel.clipboard.write(text).catch(problem);
});
bezel.on("bezel:menu", ({ id }: { id: string }) => void run(id).catch(problem));
bezel.on("bezel:resize", () => {
  bezel.invoke("bezel.window.state").then((s) => document.body.classList.toggle("fullscreen", !!s.fullscreen), () => {});
});

const paneAt = (at: { x: number; y: number }): Pane | undefined => {
  const box = document.elementFromPoint(at.x, at.y)?.closest(".pane");
  return current?.panes.find((p) => p.element === box);
};
const markDrop = (pane?: Pane): void => {
  current?.panes.forEach((p) => p.element.toggleAttribute("data-drop", p === pane));
};
bezel.on("bezel:drag-enter", (at) => markDrop(paneAt(at)));
bezel.on("bezel:drag-over", (at) => markDrop(paneAt(at)));
bezel.on("bezel:drag-leave", () => markDrop());
bezel.on("bezel:drop", (drop: { x: number; y: number; paths?: string[] }) => {
  markDrop();
  const pane = paneAt(drop);
  if (!pane || !drop.paths?.length) return;
  pane.surface.paste(quotePaths(drop.paths));
  pane.surface.focus();
});

document.addEventListener("visibilitychange", () => {
  current?.panes.forEach((pane) => pane.send("visible", { visible: !document.hidden }));
});
window.addEventListener("focus", () => {
  current?.button.removeAttribute("data-bell");
  document.body.classList.remove("behind");
  if ($("find").hidden && $("looks").hidden) current?.active.surface.focus();
});

window.addEventListener("blur", () => document.body.classList.add("behind"));

$("add").onclick = () => void run("new-tab").catch(problem);
$("look").onclick = () => openLooks($("looks").hidden);
document.addEventListener("pointerdown", (e) => {
  if (!(e.target as Element).closest("#looks, #look")) openLooks(false);
}, true);
$("query").oninput = () => void finder.search(true);
$("query").onkeydown = (e) => {
  if (e.key === "Escape") finder.close();
};
$<HTMLFormElement>("find").onsubmit = (e) => e.preventDefault();
$("find").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.target !== $("query") || e.isComposing) return;
  e.preventDefault();
  finder.step(e.shiftKey ? 1 : -1);
});
$("older").onclick = () => finder.step(-1);
$("newer").onclick = () => finder.step(1);
$("done").onclick = () => finder.close();
$("case").onclick = () => {
  $("case").setAttribute("aria-pressed", String($("case").getAttribute("aria-pressed") !== "true"));
  void finder.search(true);
};

buildLooks();
applyTheme(themeName);
new Tab("");

/** For `clackterm --headless --eval`: the same actions as the menus, and what is on screen. */
(window as unknown as { clackterm: object }).clackterm = {
  run,
  type: (text: string) => current?.active.write(text),
  state: () => ({
    theme: themeName,
    fontSize,
    opacity,
    tabs: tabs.map((tab) => ({ label: tab.label(), active: tab === current, panes: tab.panes.map((p) => p.id), activePane: tab.active.id })),
    viewport: current?.active.surface.getViewportState(),
    lines: current?.active.surface.getVisibleLines(),
    find: $("find").hidden ? null : { count: $("count").textContent, marks: finder.pane?.marks.childElementCount ?? 0 },
  }),
};
