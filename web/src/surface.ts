/** Canvas2D terminal surface: paints CTRM frames and turns DOM input into terminal input. */

import { drawGlyph, glyphRects, isFillGlyph, isGeometricGlyph, lineThickness, shadeAlpha } from "./glyphs.ts";
import {
  encodeKeyEvent,
  encodeMouseEvent,
  preparePaste,
  type MouseButton,
  type PasteResult,
} from "./input.ts";
import { hyperlinkSpanAt, isSafeLink, linkAt, type LinkRow, type LinkSpan } from "./links.ts";
import {
  ATTRS,
  CURSOR_HIDDEN_ROW,
  CURSOR_STYLE,
  MOUSE_MODE,
  contrastRatio,
  decodeFrame,
  ensureContrast,
  mixRgb,
  resolveColor,
  type DecodedFrame,
  type DecodedRow,
  type DecodedRun,
} from "./protocol.ts";
import {
  DEFAULT_WORD_SEPARATORS,
  extractSelectionText,
  isEmptyRange,
  lineRangeAt,
  selectedColumns,
  unionRange,
  wordRangeAt,
  type SelectionLine,
  type SelectionPoint,
  type SelectionRange,
} from "./selection.ts";
import { isPlainText, rowCells, splitCells } from "./text.ts";
import { PARETO_DARK, cssColor, resolveTheme, type ClackTermTheme, type ResolvedTheme } from "./themes.ts";

export type CursorShape = "block" | "underline" | "bar";

export interface FontOptions {
  fontFamily?: string;
  /** CSS pixels. */
  fontSize?: number;
  lineHeight?: number;
  fontWeight?: string | number;
  fontWeightBold?: string | number;
}

export interface ClackTermSurfaceOptions extends FontOptions {
  theme?: ClackTermTheme;
  /** Leave the default background unpainted so whatever is behind shows through. */
  allowTransparency?: boolean;
  /** WCAG ratio text is adjusted to meet; 1 turns adjustment off. */
  minimumContrastRatio?: number;
  /** User preference; applies until the application picks a style itself. */
  cursorStyle?: CursorShape;
  cursorBlink?: boolean;
  macOptionIsMeta?: boolean;
  macOptionClickForcesSelection?: boolean;
  rightClickSelectsWord?: boolean;
  /** Plain drags select text even while an application tracks the mouse. Default true. */
  dragSelectsOverMouseApps?: boolean;
  /** See `KeyEncodeOptions.modifiedEnterAsCsiU`. */
  modifiedEnterAsCsiU?: boolean;
  wordSeparators?: string;
  scrollSensitivity?: number;
  /** Show the "Jump to bottom" button while scrolled up. Default true. */
  showScrollBadge?: boolean;
  /** Refit when the container, fonts or pixel ratio change. Default true. */
  autoFit?: boolean;
  disableStdin?: boolean;
  ariaLabel?: string;
  /** Override platform detection. */
  isMac?: boolean;

  onData?(data: string): void;
  onResize?(cols: number, rows: number): void;
  /** Positive scrolls up into history, matching the engine's `scroll_viewport`. */
  onScroll?(deltaLines: number): void;
  onSnapBottom?(): void;
  onLinkClick?(url: string): void;
  /** Resolve an OSC 8 cell (viewport row/column) through the engine's `hyperlink_at`. */
  resolveHyperlink?(row: number, col: number): string | null | Promise<string | null>;
  onSelectionChange?(text: string): void;
  /** Takes over delivery of pasted text. Without it the surface sends `onData`. */
  onPaste?(text: string): void;
  onPasteRefused?(refusal: Extract<PasteResult, { ok: false }>): void;
  onTitleChange?(title: string): void;
  onBell?(): void;
  /** A delta frame was missed; request a full snapshot. */
  onFrameGap?(expectedSeq: number, receivedSeq: number): void;
}

export interface CellMetrics {
  /** Device pixels, always integers. */
  width: number;
  height: number;
  baseline: number;
  dpr: number;
}

export interface ViewportState {
  cols: number;
  rows: number;
  scrollbackLen: number;
  viewportOffset: number;
  followBottom: boolean;
  altScreen: boolean;
  /** Raw `mouse_mode` byte. */
  mouseMode: number;
  bracketedPaste: boolean;
}

interface PaintPiece {
  /** 0 batched text, 1 geometric glyph and its repeats, 2 individually fitted character, 3 batched wide characters. */
  kind: 0 | 1 | 2 | 3;
  col: number;
  width: number;
  text: string;
  /** The character of kinds 1 and 2. */
  cp: number;
  /** How often kind 1 repeats in `width`. */
  count: number;
}

interface SurfaceRow {
  runs: DecodedRun[];
  wrapped: boolean;
  pieces: PaintPiece[][] | null;
  cells: string[] | null;
}

interface HoverLink {
  url: string | null;
  spans: LinkSpan[];
}

interface Cell {
  row: number;
  col: number;
}

type DragMode = "char" | "word" | "line";

const DEFAULT_FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const DRAG_THRESHOLD_PX = 4;
const BLINK_MS = 530;
const EDGE_SCROLL_MS = 50;
/** Give up waiting for the engine to answer an edge scroll after this many ticks. */
const EDGE_SCROLL_PATIENCE = 10;
const MAX_CACHED_WIDTHS = 4096;
/** With more backgrounds than this, an image is faster. */
const MAX_RECTS = 64;
const BUTTONS: readonly MouseButton[] = ["left", "middle", "right"];

function detectMac(): boolean {
  return typeof navigator !== "undefined" && /^Mac|^iP/.test(navigator.platform);
}

const emptyRow = (): SurfaceRow => ({ runs: [], wrapped: false, pieces: null, cells: null });

/** Characters every monospace font draws at its nominal advance, so runs of them batch. */
const isPlainChar = (cp: number): boolean => cp >= 0x20 && cp < 0x250 && cp !== 0xad;

/** Kana, Han and Hangul syllables: nearly every font gives them one width, so runs of them can batch too. */
const isSquareChar = (cp: number): boolean =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0x3041 && cp <= 0x3096) ||
  (cp >= 0x30a1 && cp <= 0x30fa) ||
  (cp >= 0x3400 && cp <= 0x4dbf);

const isBlankText = (text: string): boolean => text.charCodeAt(0) <= 0x20 ? text.trim() === "" : text === "\u3000" || text === "\xa0";

const NO_PIECES: PaintPiece[] = [];

const DECORATIONS =
  ATTRS.UNDERLINE | ATTRS.DOUBLE_UNDERLINE | ATTRS.CURLY_UNDERLINE | ATTRS.HAS_HYPERLINK | ATTRS.STRIKETHROUGH;

function sameRuns(a: readonly DecodedRun[], b: readonly DecodedRun[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const [p, q] = [a[i]!, b[i]!];
    if (
      p.text !== q.text || p.fg !== q.fg || p.bg !== q.bg || p.attrs !== q.attrs ||
      p.startCol !== q.startCol || p.cellCount !== q.cellCount
    ) {
      return false;
    }
  }
  return true;
}

/** Measure a cell in whole device pixels from the canvas font metrics. */
export function measureCellMetrics(
  ctx: CanvasRenderingContext2D,
  font: Required<FontOptions>,
  dpr: number,
): CellMetrics {
  const px = font.fontSize * dpr;
  ctx.font = `${font.fontWeight} ${px}px ${font.fontFamily}`;
  const m = ctx.measureText("W".repeat(32));
  const ascent = m.fontBoundingBoxAscent || px * 0.95;
  const descent = m.fontBoundingBoxDescent || px * 0.25;
  const natural = Math.ceil(ascent + descent);
  const height = Math.max(1, Math.floor(natural * font.lineHeight));
  return {
    width: Math.max(1, Math.round(m.width / 32)),
    height,
    baseline: Math.round((height - (ascent + descent)) / 2 + ascent),
    dpr,
  };
}

export class ClackTermSurface {
  readonly element: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly textarea: HTMLTextAreaElement;

  private readonly options: ClackTermSurfaceOptions;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly doc: Document;
  private readonly win: Window & typeof globalThis;
  private readonly isMac: boolean;
  private readonly badge: HTMLButtonElement;
  private readonly abort = new AbortController();
  private readonly resizeObserver: ResizeObserver | null;
  private dprQuery: MediaQueryList | null = null;

  private font: Required<FontOptions>;
  private theme: ResolvedTheme;
  private metrics: CellMetrics;
  private fonts: { css: string; spacing: number }[] = [];
  /** By style, as in `fonts`. */
  private readonly glyphWidths = [0, 1, 2, 3].map(() => new Map<string, number>());
  private readonly contrastCache = new Map<number, number>();

  private rows: SurfaceRow[] = [];
  private cols = 0;
  private dirty = new Uint8Array(0);
  private frame: DecodedFrame | null = null;
  private fitted: { cols: number; rows: number } | null = null;

  private raf = 0;
  private paused = false;
  private disposed = false;
  private focused = false;
  private composing = false;

  private blinkTimer = 0;
  private blinkOn = true;
  private paintedCursorRow = -1;
  // What the context is set to while painting; reading it back is slow and returns normalised strings.
  private activeStyle = 0;
  private activeSpacing = 0;
  /** `0xRRGGBB`, or -1 for anything else. */
  private activeFill = -1;
  private readonly canSpace: boolean;
  /** A pixel per cell, for frames with many backgrounds. */
  private colorMap: { context: CanvasRenderingContext2D; image: ImageData } | null = null;

  private selection: SelectionRange | null = null;
  private selectionText = "";
  private readonly lineCache = new Map<number, SelectionLine>();
  private drag: { mode: DragMode; anchor: SelectionRange; moved: boolean; x: number; y: number } | null = null;
  private edgeTimer = 0;
  private edgeWait: { offset: number; ticks: number } | null = null;
  /** Primary press over a mouse-tracking app, not yet known to be a click or a drag. */
  private pendingPress: MouseEvent | null = null;
  /** Buttons whose press the application saw. */
  private forwarded: MouseButton | null = null;
  private lastMoveCell = "";

  private hover: HoverLink | null = null;
  private pointer: { x: number; y: number } | null = null;
  private wheelRemainder = 0;

  constructor(container: HTMLElement, options: ClackTermSurfaceOptions = {}) {
    this.options = { ...options };
    this.doc = container.ownerDocument;
    this.win = this.doc.defaultView ?? window;
    this.isMac = options.isMac ?? detectMac();
    this.font = {
      fontFamily: options.fontFamily ?? DEFAULT_FONT,
      fontSize: options.fontSize ?? 13,
      lineHeight: options.lineHeight ?? 1,
      fontWeight: options.fontWeight ?? 400,
      fontWeightBold: options.fontWeightBold ?? 700,
    };
    this.theme = resolveTheme(options.theme ?? PARETO_DARK);

    this.element = this.doc.createElement("div");
    this.element.className = "clackterm";
    this.element.style.cssText =
      "position:relative;width:100%;height:100%;overflow:hidden;cursor:text;user-select:none;-webkit-user-select:none";

    this.canvas = this.doc.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.style.cssText = "position:absolute;top:0;left:0;display:block";
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("clackterm: Canvas2D is unavailable");
    this.ctx = ctx;
    this.canSpace = "letterSpacing" in ctx;

    this.textarea = this.doc.createElement("textarea");
    this.textarea.setAttribute("aria-label", options.ariaLabel ?? "Terminal input");
    for (const name of ["autocorrect", "autocapitalize", "autocomplete"]) {
      this.textarea.setAttribute(name, "off");
    }
    this.textarea.spellcheck = false;
    this.textarea.readOnly = !!options.disableStdin;

    this.badge = this.doc.createElement("button");
    this.badge.type = "button";
    this.badge.className = "clackterm-jump";
    this.badge.textContent = "Jump to bottom";

    this.element.append(this.canvas, this.textarea, this.badge);
    container.append(this.element);

    this.metrics = measureCellMetrics(ctx, this.font, this.dpr());
    this.applyFont();
    this.styleBadge();
    this.resetTextarea();
    this.listen();

    const autoFit = options.autoFit !== false;
    this.resizeObserver =
      autoFit && this.win.ResizeObserver ? new this.win.ResizeObserver(() => this.fit()) : null;
    this.resizeObserver?.observe(this.element);
    // No callbacks from the constructor: the caller has no reference yet.
    this.sizeCanvas();
  }

  // ------------------------------------------------------------ public API

  applyFrame(input: ArrayBuffer | Uint8Array | DecodedFrame): void {
    if (this.disposed) return;
    const next = "dirtyRows" in input ? input : decodeFrame(input);
    const previous = this.frame;
    if (previous && !next.fullSnapshot) {
      const step = (next.seq - previous.seq) | 0;
      if (step < 0) return; // Overtaken by a newer frame.
      if (step > 1) this.options.onFrameGap?.((previous.seq + 1) >>> 0, next.seq);
    }

    // Lines about to scroll away stay copyable.
    if (this.selection) this.cacheSelectedLines();

    const resized = !previous || previous.cols !== next.cols || previous.rows !== next.rows;
    if (resized) {
      this.cols = next.cols;
      this.rows.length = Math.min(this.rows.length, next.rows);
      while (this.rows.length < next.rows) this.rows.push(emptyRow());
      this.dirty = new Uint8Array(next.rows).fill(1);
      for (const row of this.rows) row.cells = null;
    }
    for (const row of next.dirtyRows) this.storeRow(row);
    if (next.fullSnapshot) {
      const present = new Uint8Array(next.rows);
      for (const row of next.dirtyRows) present[row.row] = 1;
      for (let i = 0; i < next.rows; i++) if (!present[i]) this.storeRow({ row: i, wrapped: false, runs: [] });
    }
    if (previous && previous.reverseVideo !== next.reverseVideo) this.dirty.fill(1);
    this.frame = next;

    const viewportMoved =
      !previous ||
      previous.scrollbackLen - previous.viewportOffset !== next.scrollbackLen - next.viewportOffset;
    if (this.selection) {
      if (previous && (previous.altScreen !== next.altScreen || previous.cols !== next.cols)) {
        this.endDrag();
        this.clearSelection();
      } else {
        if (viewportMoved) this.dirty.fill(1);
        if (this.drag) {
          if (this.drag.moved) this.extendDrag(this.drag.x, this.drag.y);
        }
        else if (this.selectionWasOverwritten()) this.clearSelection();
      }
    }

    if (
      previous &&
      (previous.cursorCol !== next.cursorCol ||
        previous.cursorRow !== next.cursorRow ||
        previous.cursorVisible !== next.cursorVisible ||
        previous.cursorStyle !== next.cursorStyle)
    ) {
      this.markDirty(previous.cursorRow);
      this.markDirty(next.cursorRow);
      if (this.composing) this.positionTextarea();
      this.restartBlink();
    } else if (!previous) this.restartBlink();

    this.updateHover();
    this.updateBadge();
    if (next.title !== null) this.options.onTitleChange?.(next.title);
    if (next.bell) this.options.onBell?.();

    if (next.fullSnapshot) this.paint();
    else this.schedule();
  }

  setTheme(theme: ClackTermTheme): void {
    this.theme = resolveTheme(theme);
    this.contrastCache.clear();
    this.styleBadge();
    this.refresh();
  }

  setFont(font: FontOptions): void {
    const defined = Object.fromEntries(Object.entries(font).filter(([, v]) => v !== undefined));
    this.font = { ...this.font, ...defined };
    this.remeasure();
  }

  setCursor(cursor: { style?: CursorShape; blink?: boolean }): void {
    if (cursor.style !== undefined) this.options.cursorStyle = cursor.style;
    if (cursor.blink !== undefined) this.options.cursorBlink = cursor.blink;
    this.restartBlink();
  }

  setAllowTransparency(allow: boolean): void {
    this.options.allowTransparency = allow;
    this.refresh();
  }

  setMinimumContrastRatio(ratio: number): void {
    this.options.minimumContrastRatio = ratio;
    this.contrastCache.clear();
    this.refresh();
  }

  setDisableStdin(disabled: boolean): void {
    this.options.disableStdin = disabled;
    this.textarea.readOnly = disabled;
  }

  /**
   * Size the canvas to the container and report the whole cells that fit.
   * Returns null while the container has no size.
   */
  fit(): { cols: number; rows: number } | null {
    if (this.disposed) return null;
    const width = this.element.clientWidth;
    const height = this.element.clientHeight;
    if (width === 0 || height === 0) return null;
    if (this.dpr() !== this.metrics.dpr) this.applyFont();
    this.sizeCanvas();
    const { dpr } = this.metrics;
    const cols = Math.max(2, Math.floor((width * dpr) / this.metrics.width));
    const rows = Math.max(1, Math.floor((height * dpr) / this.metrics.height));
    if (this.fitted?.cols !== cols || this.fitted.rows !== rows) {
      this.fitted = { cols, rows };
      this.options.onResize?.(cols, rows);
    }
    return { cols, rows };
  }

  /** Repaint everything on the next animation frame. */
  refresh(): void {
    this.dirty.fill(1);
    this.schedule();
  }

  focus(): void {
    this.textarea.focus({ preventScroll: true });
  }

  blur(): void {
    this.textarea.blur();
  }

  getSelection(): string {
    return this.selectionText;
  }

  /**
   * Absolute range (line 0 = oldest scrollback line), or null. `complete` is
   * false when some selected lines were never on screen; ask the engine for
   * those with `extract_range_text`.
   */
  getSelectionRange(): (SelectionRange & { complete: boolean }) | null {
    if (!this.selection) return null;
    const { complete } = extractSelectionText(this.selection, this.cols, this.lookup);
    return { ...this.selection, complete };
  }

  clearSelection(): void {
    this.setSelection(null);
  }

  /** Select every line in the viewport. */
  selectAll(): void {
    if (this.rows.length === 0) return;
    const first = this.topLine();
    this.setSelection({
      start: { line: first, col: 0 },
      end: { line: first + this.rows.length - 1, col: this.cols },
    });
  }

  getViewportState(): ViewportState {
    const f = this.frame;
    return {
      cols: this.cols || (this.fitted?.cols ?? 0),
      rows: this.rows.length || (this.fitted?.rows ?? 0),
      scrollbackLen: f?.scrollbackLen ?? 0,
      viewportOffset: f?.viewportOffset ?? 0,
      followBottom: f?.followBottom ?? true,
      altScreen: f?.altScreen ?? false,
      mouseMode: f?.mouseMode ?? 0,
      bracketedPaste: f?.bracketedPaste ?? false,
    };
  }

  getVisibleLines(): string[] {
    return this.rows.map((_, i) => this.cellsOf(i).join("").trimEnd());
  }

  getCellMetrics(): CellMetrics {
    return { ...this.metrics };
  }

  scrollToBottom(): void {
    this.wheelRemainder = 0;
    this.options.onSnapBottom?.();
    // The next frame confirms the offset; until then the button must not linger.
    this.showBadge(false);
  }

  /** Send text as a paste, wrapped when the application enabled bracketed paste. */
  paste(text: string): boolean {
    const result = preparePaste(text, { bracketedPaste: !!this.frame?.bracketedPaste });
    if (!result.ok) {
      if (result.reason !== "empty") {
        if (this.options.onPasteRefused) this.options.onPasteRefused(result);
        else console.error(`clackterm: paste refused (${result.reason}, ${result.bytes} bytes)`);
      }
      return false;
    }
    return this.sendInput(result.payload);
  }

  /** While paused, frames still update state but the canvas holds no memory. */
  setPaused(paused: boolean): void {
    if (this.disposed || paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      this.cancelScheduled();
      this.stopBlink();
      this.endDrag();
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.colorMap = null;
      return;
    }
    if (!this.fit()) this.refresh();
    this.restartBlink();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelScheduled();
    this.stopBlink();
    this.endDrag();
    this.abort.abort();
    this.resizeObserver?.disconnect();
    this.dprQuery = null;
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.element.remove();
    this.rows = [];
    this.frame = null;
    this.selection = null;
    this.selectionText = "";
    this.lineCache.clear();
    this.colorMap = null;
    for (const widths of this.glyphWidths) widths.clear();
    this.contrastCache.clear();
  }

  // --------------------------------------------------------- buffer access

  /** A row that says what it already said is not painted again. */
  private storeRow(row: DecodedRow): void {
    const old = this.rows[row.row]!;
    if (sameRuns(old.runs, row.runs)) {
      old.wrapped = row.wrapped;
      return;
    }
    this.rows[row.row] = { runs: row.runs, wrapped: row.wrapped, pieces: null, cells: null };
    this.dirty[row.row] = 1;
  }

  private cellsOf(index: number): string[] {
    const row = this.rows[index]!;
    return (row.cells ??= rowCells(row.runs, this.cols));
  }

  /** Absolute line number of the first visible row. */
  private topLine(): number {
    return this.frame ? this.frame.scrollbackLen - this.frame.viewportOffset : 0;
  }

  private readonly lookup = (line: number): SelectionLine | undefined => {
    const index = line - this.topLine();
    const row = this.rows[index];
    if (row) return { cells: this.cellsOf(index), wrapped: row.wrapped };
    return this.lineCache.get(line);
  };

  private markDirty(row: number): void {
    if (row < this.dirty.length) this.dirty[row] = 1;
  }

  // --------------------------------------------------------- sizing, fonts

  private dpr(): number {
    return this.win.devicePixelRatio || 1;
  }

  private applyFont(): void {
    this.metrics = measureCellMetrics(this.ctx, this.font, this.dpr());
    for (const widths of this.glyphWidths) widths.clear();
    this.dirty.fill(1);
    const px = this.font.fontSize * this.metrics.dpr;
    // Index: bit 0 bold, bit 1 italic. `spacing` closes the gap between the
    // font's fractional advance and the whole-pixel cell.
    this.fonts = [0, 1, 2, 3].map((style) => {
      const weight = style & 1 ? this.font.fontWeightBold : this.font.fontWeight;
      const css = `${style & 2 ? "italic " : ""}${weight} ${px}px ${this.font.fontFamily}`;
      this.ctx.font = css;
      return { css, spacing: this.metrics.width - this.ctx.measureText("W".repeat(32)).width / 32 };
    });
    this.textarea.style.font = `${this.font.fontWeight} ${this.font.fontSize}px ${this.font.fontFamily}`;
    this.watchDpr();
  }

  private remeasure(): void {
    if (this.disposed) return;
    this.applyFont();
    if (!this.fit()) this.schedule();
  }

  private watchDpr(): void {
    if (this.options.autoFit === false || typeof this.win.matchMedia !== "function") return;
    if (this.dprQuery) this.dprQuery.onchange = null;
    this.dprQuery = this.win.matchMedia(`(resolution: ${this.metrics.dpr}dppx)`);
    this.dprQuery.onchange = () => {
      if (!this.disposed) this.fit();
    };
  }

  /** Resizing a canvas blanks it, so the repaint happens in the same task. */
  private sizeCanvas(): void {
    if (this.paused) return;
    const { dpr } = this.metrics;
    const width = Math.round(this.element.clientWidth * dpr);
    const height = Math.round(this.element.clientHeight * dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.canvas.style.width = `${width / dpr}px`;
      this.canvas.style.height = `${height / dpr}px`;
      this.dirty.fill(1);
    }
    if (this.dirty.includes(1) || !this.frame) this.paint();
  }

  // -------------------------------------------------------------- painting

  private schedule(): void {
    if (this.raf || this.paused || this.disposed) return;
    this.raf = this.win.requestAnimationFrame(() => {
      this.raf = 0;
      this.paint();
    });
  }

  private cancelScheduled(): void {
    if (this.raf) this.win.cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private paint(): void {
    this.cancelScheduled();
    if (this.paused || this.disposed || this.canvas.width === 0) return;
    const { ctx, canvas } = this;
    const ch = this.metrics.height;
    ctx.textBaseline = "alphabetic";
    ctx.fontKerning = "none";
    ctx.font = this.fonts[0]!.css;
    this.activeStyle = 0;
    if (this.canSpace) ctx.letterSpacing = "0px";
    this.activeSpacing = 0;
    this.activeFill = -1;

    const list: number[] = [];
    for (let row = 0; row < this.rows.length; row++) {
      if (this.dirty[row] && row * ch < canvas.height) list.push(row);
    }
    if (list.length === 0 && this.frame) {
      this.dirty.fill(0);
      return;
    }
    if (!this.dirty.includes(0)) this.fillBackground(0, 0, canvas.width, canvas.height);
    else for (const row of list) this.fillBackground(0, row * ch, canvas.width, ch);
    this.dirty.fill(0);
    this.paintBackgrounds(list);
    for (const row of list) {
      if (!this.isBlank(row)) this.within([0, row * ch, canvas.width, ch], () => this.paintRow(row, row * ch));
    }
  }

  /** A row that shows the background only. */
  private isBlank(index: number): boolean {
    return (
      this.rows[index]!.runs.length === 0 && !this.selection && !this.hover && this.frame?.cursorRow !== index
    );
  }

  /** Runs `draw` with painting limited to `rects`; the context is afterwards as it was before. */
  private within(rects: readonly number[], draw: () => void): void {
    const { ctx, activeStyle, activeSpacing, activeFill } = this;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < rects.length; i += 4) ctx.rect(rects[i]!, rects[i + 1]!, rects[i + 2]!, rects[i + 3]!);
    ctx.clip();
    draw();
    ctx.restore();
    this.activeStyle = activeStyle;
    this.activeSpacing = activeSpacing;
    this.activeFill = activeFill;
  }

  // Setting a property of the context costs far more than comparing two numbers.

  private setFill(rgb: number): void {
    if (this.activeFill === rgb) return;
    this.activeFill = rgb;
    this.ctx.fillStyle = cssColor(rgb);
  }

  private setFillCss(css: string): void {
    this.activeFill = -1;
    this.ctx.fillStyle = css;
  }

  private setStyle(style: number): void {
    if (this.activeStyle === style) return;
    this.activeStyle = style;
    this.ctx.font = this.fonts[style]!.css;
  }

  private setSpacing(spacing: number): void {
    if (this.activeSpacing === spacing) return;
    this.activeSpacing = spacing;
    this.ctx.letterSpacing = `${spacing}px`;
  }

  private fillBackground(x: number, y: number, w: number, h: number): void {
    const { ctx } = this;
    const { rgb, alpha } = this.theme.background;
    if (this.frame?.reverseVideo) this.setFill(this.theme.foreground);
    else if (this.options.allowTransparency) {
      ctx.clearRect(x, y, w, h);
      // An opaque theme background means "let the glass through"; a tint is painted.
      if (alpha === 0 || alpha === 1) return;
      this.setFillCss(cssColor(rgb, alpha));
    } else this.setFill(rgb);
    ctx.fillRect(x, y, w, h);
  }

  /** Cell backgrounds of the rows in `list`, before anything else of them is painted. */
  private paintBackgrounds(list: readonly number[]): void {
    const { ctx, cols } = this;
    const { width: cw, height: ch } = this.metrics;
    // Row, first column, last column plus 1 and colour of every rectangle; neighbours of one colour are one.
    const rects: number[] = [];
    for (const index of list) {
      let color = -1;
      let from = 0;
      let to = 0;
      for (const run of this.rows[index]!.runs) {
        const bg = this.runBackground(run) ?? -1;
        if (bg !== color || run.startCol !== to) {
          if (color >= 0) rects.push(index, from, to, color);
          color = bg;
          from = run.startCol;
        }
        to = run.startCol + run.cellCount;
      }
      if (color >= 0) rects.push(index, from, to, color);
    }
    if (rects.length <= MAX_RECTS * 4) {
      for (let i = 0; i < rects.length; i += 4) {
        this.setFill(rects[i + 3]!);
        ctx.fillRect(rects[i + 1]! * cw, rects[i]! * ch, (rects[i + 2]! - rects[i + 1]!) * cw, ch);
      }
      return;
    }

    // Gradients and pictures: thousands of rectangles take milliseconds, one image with a pixel per cell does not.
    const height = this.rows.length;
    let map = this.colorMap;
    if (!map || map.image.width !== cols || map.image.height !== height) {
      const canvas = this.doc.createElement("canvas");
      canvas.width = cols;
      canvas.height = height;
      const context = canvas.getContext("2d")!;
      const image = context.createImageData(cols, height);
      this.colorMap = map = { context, image };
    }
    const { data } = map.image;
    data.fill(0);
    for (let i = 0; i < rects.length; i += 4) {
      const color = rects[i + 3]!;
      const start = rects[i]! * cols;
      const end = (start + Math.min(rects[i + 2]!, cols)) * 4;
      for (let at = (start + rects[i + 1]!) * 4; at < end; at += 4) {
        data[at] = color >>> 16;
        data[at + 1] = (color >>> 8) & 0xff;
        data[at + 2] = color & 0xff;
        data[at + 3] = 255;
      }
    }
    map.context.putImageData(map.image, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(map.context.canvas, 0, 0, cols * cw, height * ch);
    // Emoji are images as well.
    ctx.imageSmoothingEnabled = true;
  }

  private paintRow(index: number, y: number): void {
    const { ctx } = this;
    const row = this.rows[index]!;
    const { width: cw, height: ch } = this.metrics;

    const selected =
      this.selection &&
      selectedColumns(this.selection, this.topLine() + index, this.cols, this.cellsOf(index));
    if (selected) {
      this.setFillCss(this.focused ? this.theme.selectionBackground : this.theme.selectionInactiveBackground);
      ctx.fillRect(selected[0] * cw, y, (selected[1] - selected[0]) * cw, ch);
    }

    if (selected && this.theme.selectionForeground !== null) {
      const left = selected[0] * cw;
      const right = selected[1] * cw;
      this.within([0, y, left, ch, right, y, this.canvas.width - right, ch], () => this.paintText(row, y, null));
      this.within([left, y, right - left, ch], () => this.paintText(row, y, this.theme.selectionForeground));
    } else this.paintText(row, y, null);

    for (const span of this.hover?.spans ?? []) {
      if (span.row !== index) continue;
      const run = row.runs.find((r) => span.startCol < r.startCol + r.cellCount && span.startCol >= r.startCol);
      this.setFill(run ? this.runForeground(run, true) : this.defaultForeground());
      this.underline(span.startCol * cw, y, (span.endCol - span.startCol) * cw, "solid");
    }
    if (this.frame?.cursorRow === index) this.paintCursor(row, y);
  }

  private piecesOf(row: SurfaceRow): readonly PaintPiece[][] {
    if (row.pieces) return row.pieces;
    const all: PaintPiece[][] = [];
    // The last piece of the row while more wide characters may join it.
    let open: PaintPiece | null = null;
    let before: DecodedRun | null = null;
    for (const run of row.runs) {
      const { text, cellCount, startCol } = run;
      if (
        open &&
        (startCol !== open.col + open.width || run.fg !== before!.fg || run.bg !== before!.bg || run.attrs !== before!.attrs)
      ) {
        open = null;
      }
      before = run;
      // The engine gives every wide character a run of its own.
      if (cellCount === 2 && text.length === 1 && isSquareChar(text.charCodeAt(0))) {
        if (open) {
          open.text += text;
          open.width += 2;
          all.push(NO_PIECES);
        } else {
          open = { kind: 3, col: startCol, width: 2, text, cp: 0, count: 1 };
          all.push([open]);
        }
        continue;
      }
      open = null;
      if (text.length === cellCount && isPlainText(text)) {
        all.push(isBlankText(text) ? NO_PIECES : [{ kind: 0, col: startCol, width: cellCount, text, cp: 0, count: 1 }]);
        continue;
      }
      const pieces: PaintPiece[] = [];
      let last: PaintPiece | null = null;
      let col = startCol;
      for (const cell of splitCells(text, cellCount)) {
        const cp = cell.text.codePointAt(0)!;
        const single = cell.text.length === (cp > 0xffff ? 2 : 1);
        const kind = single && isGeometricGlyph(cp) ? 1 : single && cell.width === 1 && isPlainChar(cp) ? 0 : 2;
        if (kind === 0 && last?.kind === 0) {
          last.text += cell.text;
          last.width++;
        } else if (kind === 1 && last?.kind === 1 && last.cp === cp && last.width === last.count && cell.width === 1) {
          last.width++;
          last.count++;
        }
        else {
          last = { kind, col, width: cell.width, text: cell.text, cp, count: 1 };
          pieces.push(last);
        }
        col += cell.width;
      }
      all.push(pieces.filter((piece) => !isBlankText(piece.text)));
    }
    return (row.pieces = all);
  }

  /** With `from` and `to`, only what can reach these columns has to be painted. */
  private paintText(row: SurfaceRow, y: number, override: number | null, from = 0, to = Infinity): void {
    const pieces = this.piecesOf(row);
    const { runs } = row;
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i]!;
      if (run.attrs & ATTRS.HIDDEN) continue;
      const list = pieces[i]!;
      const decorated = (run.attrs & DECORATIONS) !== 0;
      if (list.length === 0 && !decorated) continue;
      const color = override ?? this.runForeground(run, true);
      for (const piece of list) {
        // One column more on both sides: italics lean out of theirs.
        if (piece.col > to || piece.col + piece.width < from) continue;
        if (piece.kind === 1) this.paintGeometry(piece, y, override ?? (isFillGlyph(piece.cp) ? this.runForeground(run, false) : color));
        else {
          this.setFill(color);
          this.paintPiece(piece, run.attrs, y);
        }
      }
      if (decorated) {
        this.setFill(color);
        this.paintDecorations(run, y);
      }
    }
  }

  /** The same geometric character `piece.count` times. */
  private paintGeometry(piece: PaintPiece, y: number, color: number): void {
    const { ctx } = this;
    const { cp, count } = piece;
    const x = piece.col * this.metrics.width;
    const cw = (piece.width / count) * this.metrics.width;
    const ch = this.metrics.height;
    this.setFill(color);
    const shade = shadeAlpha(cp);
    if (shade > 0) {
      ctx.globalAlpha = shade;
      ctx.fillRect(x, y, count * cw, ch);
      ctx.globalAlpha = 1;
      return;
    }
    const rects = glyphRects(cp, cw, ch);
    if (rects === null) {
      for (let i = 0; i < count; i++) drawGlyph(ctx, cp, x + i * cw, y, cw, ch);
      return;
    }
    for (let r = 0; r < rects.length; r += 4) {
      const [left, top, w, h] = [rects[r]!, rects[r + 1]!, rects[r + 2]!, rects[r + 3]!];
      if (left === 0 && w === cw) ctx.fillRect(x, y + top, count * cw, h);
      else for (let i = 0; i < count; i++) ctx.fillRect(x + i * cw + left, y + top, w, h);
    }
  }

  private paintPiece(piece: PaintPiece, attrs: number, y: number): void {
    const { ctx } = this;
    const { width: cw, baseline } = this.metrics;
    const style = (attrs & ATTRS.BOLD ? 1 : 0) | (attrs & ATTRS.ITALIC ? 2 : 0);
    this.setStyle(style);
    const x = piece.col * cw;

    if (piece.kind === 0) {
      const { spacing } = this.fonts[style]!;
      // Behind a single character there is nothing to move.
      const small = piece.text.length === 1 || Math.abs(spacing * piece.text.length) < 0.25;
      if (small || this.canSpace) {
        this.setSpacing(small ? 0 : spacing);
        ctx.fillText(piece.text, x, y + baseline);
      } else {
        const chars = [...piece.text];
        for (let i = 0; i < chars.length; i++) {
          if (chars[i] !== " ") ctx.fillText(chars[i]!, x + i * cw, y + baseline);
        }
      }
      return;
    }

    if (piece.kind === 3) {
      const box = cw * 2;
      const { text } = piece;
      const natural = this.naturalWidth(text[0]!, style);
      let even = natural <= box + 0.5;
      for (let i = 1; even && i < text.length; i++) even = this.naturalWidth(text[i]!, style) === natural;
      // Some fonts move kana closer together, which only the width of the whole text tells.
      if (even && text.length > 1) {
        even = this.canSpace && Math.abs(this.naturalWidth(text, style) - natural * text.length) < 0.05;
      }
      if (even) {
        this.setSpacing(text.length === 1 ? 0 : box - natural);
        ctx.fillText(text, x + (box - natural) / 2, y + baseline);
      } else for (let i = 0; i < text.length; i++) this.paintFitted(text[i]!, x + i * box, y, box, style);
      return;
    }
    this.paintFitted(piece.text, x, y, piece.width * cw, style);
  }

  private naturalWidth(text: string, style: number): number {
    const widths = this.glyphWidths[style]!;
    let natural = widths.get(text);
    if (natural === undefined) {
      this.setSpacing(0);
      natural = this.ctx.measureText(text).width;
      if (widths.size >= MAX_CACHED_WIDTHS) widths.clear();
      widths.set(text, natural);
    }
    return natural;
  }

  /** Fallback fonts ignore the grid: centre narrower glyphs, shrink wider ones. */
  private paintFitted(text: string, x: number, y: number, box: number, style: number): void {
    const { ctx } = this;
    const { baseline } = this.metrics;
    const natural = this.naturalWidth(text, style);
    this.setSpacing(0);
    if (natural <= box + 0.5) {
      ctx.fillText(text, x + (box - natural) / 2, y + baseline);
      return;
    }
    const scale = box / natural;
    ctx.save();
    // Shrink about the middle of the line so icons stay vertically centred.
    ctx.translate(x, y + baseline - (baseline * (1 - scale)) / 2);
    ctx.scale(scale, scale);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  private paintDecorations(run: DecodedRun, y: number): void {
    const { attrs } = run;
    const { width: cw, height: ch, baseline } = this.metrics;
    const x = run.startCol * cw;
    const w = run.cellCount * cw;
    if (attrs & ATTRS.CURLY_UNDERLINE) this.underline(x, y, w, "curly");
    else if (attrs & ATTRS.DOUBLE_UNDERLINE) this.underline(x, y, w, "double");
    else if (attrs & ATTRS.UNDERLINE) this.underline(x, y, w, "solid");
    else if (attrs & ATTRS.HAS_HYPERLINK) this.underline(x, y, w, "dashed");
    if (attrs & ATTRS.STRIKETHROUGH) {
      this.ctx.fillRect(x, y + Math.round(baseline * 0.68), w, lineThickness(ch));
    }
  }

  private underline(x: number, y: number, w: number, kind: "solid" | "double" | "curly" | "dashed"): void {
    const { ctx } = this;
    const { width: cw, height: ch, baseline } = this.metrics;
    const t = lineThickness(ch);
    const top = y + Math.min(baseline + t, ch - t);
    if (kind === "solid") ctx.fillRect(x, top, w, t);
    else if (kind === "double") {
      const lower = y + Math.min(baseline + 3 * t, ch - t);
      ctx.fillRect(x, lower - 2 * t, w, t);
      ctx.fillRect(x, lower, w, t);
    } else if (kind === "dashed") {
      const dash = Math.max(1, Math.round(cw / 2));
      for (let dx = 0; dx < w; dx += cw) ctx.fillRect(x + dx, top, dash, t);
    } else {
      // One wave per cell keeps adjacent runs in phase.
      const amplitude = Math.max(t, Math.round(ch / 14));
      const middle = y + Math.min(baseline + t + amplitude, ch - t / 2 - amplitude / 2);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = t;
      ctx.beginPath();
      ctx.moveTo(x, middle);
      for (let dx = 0; dx < w; dx += cw) {
        ctx.quadraticCurveTo(x + dx + cw / 4, middle - amplitude, x + dx + cw / 2, middle);
        ctx.quadraticCurveTo(x + dx + (cw * 3) / 4, middle + amplitude, x + dx + cw, middle);
      }
      ctx.stroke();
    }
  }

  private paintCursor(row: SurfaceRow, y: number): void {
    const frame = this.frame!;
    this.paintedCursorRow = frame.cursorRow;
    if (!frame.cursorVisible || frame.cursorCol >= this.cols) return;
    const { ctx } = this;
    const { width: cw, height: ch, dpr } = this.metrics;
    const cells = this.cellsOf(frame.cursorRow);
    const col = cells[frame.cursorCol] === "" && frame.cursorCol > 0 ? frame.cursorCol - 1 : frame.cursorCol;
    const w = cells[col + 1] === "" ? cw * 2 : cw;
    const x = col * cw;
    const line = Math.max(1, Math.round(dpr));
    this.setFill(this.theme.cursor);

    if (!this.focused) {
      ctx.fillRect(x, y, w, line);
      ctx.fillRect(x, y + ch - line, w, line);
      ctx.fillRect(x, y + line, line, ch - 2 * line);
      ctx.fillRect(x + w - line, y + line, line, ch - 2 * line);
      return;
    }
    if (!this.blinkOn) return;
    const { shape } = this.cursorLook();
    if (shape === "bar") ctx.fillRect(x, y, Math.max(1, Math.round(1.5 * dpr)), ch);
    else if (shape === "underline") ctx.fillRect(x, y + ch - 2 * line, w, 2 * line);
    else {
      this.within([x, y, w, ch], () => {
        ctx.fillRect(x, y, w, ch);
        this.paintText(row, y, this.theme.cursorAccent, col - 1, col + w / cw + 1);
      });
    }
  }

  // --------------------------------------------------------------- colours

  private defaultForeground(): number {
    return this.frame?.reverseVideo ? this.theme.background.rgb : this.theme.foreground;
  }

  private defaultBackground(): number {
    return this.frame?.reverseVideo ? this.theme.foreground : this.theme.background.rgb;
  }

  /** Null when the run shows the terminal's own background. */
  private runBackground(run: DecodedRun): number | null {
    if (run.attrs & ATTRS.INVERSE) return resolveColor(run.fg, this.defaultForeground(), this.theme.palette);
    if (run.bg >>> 24 === 0) return null;
    return resolveColor(run.bg, this.defaultBackground(), this.theme.palette);
  }

  private runForeground(run: DecodedRun, adjust: boolean): number {
    const { palette } = this.theme;
    const inverse = (run.attrs & ATTRS.INVERSE) !== 0;
    const bg = this.runBackground(run) ?? this.defaultBackground();
    let fg = inverse
      ? resolveColor(run.bg, this.defaultBackground(), palette)
      : resolveColor(run.fg, this.defaultForeground(), palette);
    const dim = (run.attrs & ATTRS.DIM) !== 0;
    if (dim) fg = mixRgb(fg, bg, 0.5);
    const minimum = this.options.minimumContrastRatio ?? 1;
    if (!adjust || minimum <= 1) return fg;
    // Dim text is meant to recede, so it only has to meet half the ratio.
    const wanted = dim ? minimum / 2 : minimum;
    if (contrastRatio(fg, bg) >= wanted) return fg;
    // Both colours fit in 48 bits, leaving room for the dim flag in a double.
    const key = (fg * 0x1000000 + bg) * 2 + (dim ? 1 : 0);
    let result = this.contrastCache.get(key);
    if (result === undefined) {
      result = ensureContrast(fg, bg, wanted);
      if (this.contrastCache.size >= MAX_CACHED_WIDTHS) this.contrastCache.clear();
      this.contrastCache.set(key, result);
    }
    return result;
  }

  // ---------------------------------------------------------- cursor blink

  private cursorLook(): { shape: CursorShape; blink: boolean } {
    const style = this.frame?.cursorStyle ?? CURSOR_STYLE.BLOCK_BLINK;
    // Style 0 is also what the engine reports when nothing was requested.
    if (style === CURSOR_STYLE.BLOCK_BLINK) {
      return { shape: this.options.cursorStyle ?? "block", blink: this.options.cursorBlink ?? true };
    }
    return {
      shape: style >= CURSOR_STYLE.BAR_BLINK ? "bar" : style >= CURSOR_STYLE.UNDERLINE_BLINK ? "underline" : "block",
      blink: style % 2 === 0,
    };
  }

  private stopBlink(): void {
    if (this.blinkTimer) this.win.clearInterval(this.blinkTimer);
    this.blinkTimer = 0;
  }

  /** Show the cursor solid now, then blink if it should. */
  private restartBlink(): void {
    this.stopBlink();
    this.blinkOn = true;
    this.repaintCursor();
    const still = this.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (this.paused || this.disposed || !this.focused || still) return;
    if (!this.frame?.cursorVisible || !this.cursorLook().blink) return;
    this.blinkTimer = this.win.setInterval(() => {
      this.blinkOn = !this.blinkOn;
      this.repaintCursor();
    }, BLINK_MS);
  }

  private repaintCursor(): void {
    if (this.paintedCursorRow >= 0) this.markDirty(this.paintedCursorRow);
    if (this.frame) this.markDirty(this.frame.cursorRow);
    this.schedule();
  }

  // ------------------------------------------------------------- selection

  private setSelection(range: SelectionRange | null): void {
    const next = range && !isEmptyRange(range) ? range : null;
    const before = this.selection;
    if (!before && !next) return;
    this.selection = next;
    const top = this.topLine();
    for (const r of [before, next]) {
      if (!r) continue;
      for (let line = Math.max(r.start.line, top); line <= r.end.line && line - top < this.rows.length; line++) {
        this.markDirty(line - top);
      }
    }
    if (next) this.cacheSelectedLines();
    else this.lineCache.clear();
    const text = next ? extractSelectionText(next, this.cols, this.lookup).text : "";
    if (text !== this.selectionText || !next) {
      this.selectionText = text;
      this.options.onSelectionChange?.(text);
    }
    this.schedule();
  }

  private cacheSelectedLines(): void {
    const { start, end } = this.selection!;
    const top = this.topLine();
    for (let i = 0; i < this.rows.length; i++) {
      const line = top + i;
      if (line >= start.line && line <= end.line) {
        this.lineCache.set(line, { cells: this.cellsOf(i), wrapped: this.rows[i]!.wrapped });
      }
    }
  }

  /** True when the application replaced text under a finished selection. */
  private selectionWasOverwritten(): boolean {
    const range = this.selection!;
    const top = this.topLine();
    return this.rows.some((_, i) => {
      const cached = this.lineCache.get(top + i);
      const span = cached && selectedColumns(range, top + i, this.cols, cached.cells);
      if (!span) return false;
      const cells = this.cellsOf(i);
      if (cells === cached.cells) return false;
      for (let col = span[0]; col < span[1]; col++) if (cells[col] !== cached.cells[col]) return true;
      return false;
    });
  }

  private unitAt(mode: DragMode, point: SelectionPoint): SelectionRange {
    if (mode === "line") return lineRangeAt(point.line, this.cols, this.lookup);
    if (mode === "word") {
      const separators = this.options.wordSeparators ?? DEFAULT_WORD_SEPARATORS;
      return wordRangeAt(point, this.cols, this.lookup, separators);
    }
    return { start: point, end: point };
  }

  /** `boundary` rounds to the nearest gap between cells; otherwise the cell itself. */
  private pointAt(x: number, y: number, boundary: boolean): SelectionPoint {
    const at = this.localPoint(x, y);
    const row = Math.min(this.rows.length - 1, Math.max(0, Math.floor(at.y / this.metrics.height)));
    const col = at.x / this.metrics.width;
    const line = this.topLine() + row;
    if (boundary) return { line, col: Math.min(this.cols, Math.max(0, Math.round(col))) };
    return { line, col: Math.min(this.cols - 1, Math.max(0, Math.floor(col))) };
  }

  private beginDrag(mode: DragMode, event: MouseEvent, extend: boolean): void {
    if (this.rows.length === 0) return;
    let anchor = this.unitAt(mode, this.pointAt(event.clientX, event.clientY, mode === "char"));
    if (extend && this.selection) {
      // Grow from whichever end is farther from the click.
      const { start, end } = this.selection;
      const nearStart =
        Math.abs(anchor.start.line - start.line) * this.cols + Math.abs(anchor.start.col - start.col) <
        Math.abs(anchor.start.line - end.line) * this.cols + Math.abs(anchor.start.col - end.col);
      const fixed = nearStart ? end : start;
      anchor = { start: fixed, end: fixed };
    } else this.setSelection(mode === "char" ? null : anchor);
    this.drag = { mode, anchor, moved: false, x: event.clientX, y: event.clientY };
    if (extend) this.extendDrag(event.clientX, event.clientY);
  }

  private extendDrag(x: number, y: number): void {
    const { drag } = this;
    if (!drag) return;
    drag.x = x;
    drag.y = y;
    const head = this.unitAt(drag.mode, this.pointAt(x, y, drag.mode === "char"));
    this.setSelection(unionRange(drag.anchor, head));
  }

  private endDrag(): void {
    this.drag = null;
    this.pendingPress = null;
    this.edgeWait = null;
    if (this.edgeTimer) this.win.clearInterval(this.edgeTimer);
    this.edgeTimer = 0;
  }

  /** Scroll while a drag is held past the top or bottom edge. */
  private updateEdgeScroll(): void {
    const distance = (): number => {
      if (!this.drag) return 0;
      const { y } = this.localPoint(this.drag.x, this.drag.y);
      const bottom = this.rows.length * this.metrics.height;
      return y < 0 ? -y : y > bottom ? bottom - y : 0;
    };
    if (distance() === 0) {
      if (this.edgeTimer) this.win.clearInterval(this.edgeTimer);
      this.edgeTimer = 0;
      this.edgeWait = null;
      return;
    }
    if (this.edgeTimer) return;
    this.edgeTimer = this.win.setInterval(() => {
      const past = distance();
      const frame = this.frame;
      if (past === 0 || !frame) return;
      // One step per delivered frame, so every line passes through the
      // viewport and its text can be captured.
      if (this.edgeWait && this.edgeWait.offset === frame.viewportOffset && this.edgeWait.ticks-- > 0) return;
      const limit = past > 0 ? frame.scrollbackLen - frame.viewportOffset : frame.viewportOffset;
      const lines = Math.min(limit, this.rows.length - 1, Math.ceil(Math.abs(past) / this.metrics.height));
      if (lines <= 0) return;
      this.edgeWait = { offset: frame.viewportOffset, ticks: EDGE_SCROLL_PATIENCE };
      this.options.onScroll?.(past > 0 ? lines : -lines);
    }, EDGE_SCROLL_MS);
  }

  // ----------------------------------------------------------------- links

  private updateHover(): void {
    const next = this.pointer && !this.drag ? this.linkUnder(this.pointer.x, this.pointer.y) : null;
    const same = JSON.stringify(next) === JSON.stringify(this.hover);
    if (same) return;
    for (const link of [this.hover, next]) for (const span of link?.spans ?? []) this.markDirty(span.row);
    this.hover = next;
    this.element.style.cursor = next ? "pointer" : "text";
    this.schedule();
  }

  private linkUnder(x: number, y: number): HoverLink | null {
    const at = this.cellAt(x, y);
    if (!at) return null;
    if (this.options.resolveHyperlink) {
      const span = hyperlinkSpanAt(this.rows[at.row]!.runs, at.row, at.col);
      if (span) return { url: null, spans: [span] };
    }
    return linkAt(this.linkRows(), at.row, at.col);
  }

  /** `cells` is a getter so only the logical line being searched is expanded. */
  private linkRows(): LinkRow[] {
    const surface = this;
    return this.rows.map((row, i) => ({
      wrapped: row.wrapped,
      get cells() {
        return surface.cellsOf(i);
      },
    }));
  }

  private async activateLink(x: number, y: number): Promise<void> {
    const link = this.linkUnder(x, y);
    const at = this.cellAt(x, y);
    if (!link || !at || !this.options.onLinkClick) return;
    try {
      const visible = link.url ?? linkAt(this.linkRows(), at.row, at.col)?.url;
      const url = link.url ?? (await this.options.resolveHyperlink?.(at.row, at.col)) ?? visible;
      if (!url || this.disposed) return;
      if (isSafeLink(url)) this.options.onLinkClick(url);
      else console.warn("clackterm: refused to open a link with an unsupported scheme");
    } catch (error) {
      console.error("clackterm: hyperlink lookup failed", error);
    }
  }

  // ----------------------------------------------------------------- input

  private sendInput(data: string): boolean {
    if (this.options.disableStdin || !data) return false;
    this.options.onData?.(data);
    return true;
  }

  /** Input typed by the user, as opposed to reports: returns to the live screen. */
  private sendTyped(data: string): void {
    if (!this.sendInput(data)) return;
    this.clearSelection();
    if (this.frame && this.frame.viewportOffset > 0) this.scrollToBottom();
    if (this.blinkTimer) this.restartBlink();
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.composing) return;
    const lower = event.key.toLowerCase();
    const command = this.isMac
      ? event.metaKey && !event.ctrlKey && !event.altKey
      : event.ctrlKey && event.shiftKey && !event.altKey;
    if (command && lower === "c") {
      if (!this.isMac) event.preventDefault();
      if (!this.selectionText) return;
      // WebKit only copies when something is selected in the focused field.
      this.mirrorSelection();
      if (!this.isMac) this.doc.execCommand("copy");
      return;
    }
    if (command && lower === "a") {
      event.preventDefault();
      this.selectAll();
      return;
    }
    if (command && lower === "v") return;
    if (this.textarea.value && !event.metaKey) this.resetTextarea();
    if (event.shiftKey && !event.ctrlKey && !event.altKey && !this.frame?.altScreen) {
      const page = event.key === "PageUp" ? 1 : event.key === "PageDown" ? -1 : 0;
      if (page) {
        event.preventDefault();
        this.options.onScroll?.(page * Math.max(1, this.rows.length - 1));
        return;
      }
    }
    if (this.options.disableStdin) return;
    const data = encodeKeyEvent(event, {
      appCursorKeys: !!this.frame?.appCursorKeys,
      kittyKeyboard: !!this.frame?.kittyKeyboard,
      modifiedEnterAsCsiU: !!this.options.modifiedEnterAsCsiU,
      macOptionIsMeta: !!this.options.macOptionIsMeta,
      isMac: this.isMac,
    });
    if (data === null) return;
    event.preventDefault();
    event.stopPropagation();
    this.sendTyped(data);
  }

  private localPoint(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.element.getBoundingClientRect();
    // Undo any CSS transform (pane animations scale the element).
    const sx = rect.width > 0 ? this.element.clientWidth / rect.width : 1;
    const sy = rect.height > 0 ? this.element.clientHeight / rect.height : 1;
    const { dpr } = this.metrics;
    return { x: (clientX - rect.left) * sx * dpr, y: (clientY - rect.top) * sy * dpr };
  }

  private cellAt(clientX: number, clientY: number): Cell | null {
    const { x, y } = this.localPoint(clientX, clientY);
    const col = Math.floor(x / this.metrics.width);
    const row = Math.floor(y / this.metrics.height);
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows.length ? { row, col } : null;
  }

  private clampedCell(event: MouseEvent): Cell {
    const { line, col } = this.pointAt(event.clientX, event.clientY, false);
    return { row: line - this.topLine(), col };
  }

  /** Active tracking mode, or 0 when mouse input stays local. */
  private tracking(): number {
    if (!this.frame || this.options.disableStdin) return MOUSE_MODE.OFF;
    return this.frame.mouseMode & MOUSE_MODE.TRACKING_MASK;
  }

  private forcesSelection(event: MouseEvent): boolean {
    return event.shiftKey || (this.isMac && event.altKey && this.options.macOptionClickForcesSelection !== false);
  }

  private report(type: "down" | "up" | "move", button: MouseButton, event: MouseEvent): void {
    if (this.rows.length === 0) return;
    const cell = this.clampedCell(event);
    const data = encodeMouseEvent(
      { type, button, ...cell, shiftKey: event.shiftKey, altKey: event.altKey, ctrlKey: event.ctrlKey },
      this.frame!.mouseMode,
    );
    if (data) this.sendInput(data);
  }

  private onMouseDown(event: MouseEvent): void {
    if (event.target === this.badge) return;
    event.preventDefault(); // Keeps focus in the textarea.
    this.resetTextarea();
    this.focus();
    const button = BUTTONS[event.button];
    if (!button) return;
    const tracked = this.tracking() !== MOUSE_MODE.OFF && !this.forcesSelection(event);

    if (tracked) {
      const plainPrimary = button === "left" && !event.altKey && !event.ctrlKey;
      if (!plainPrimary || this.options.dragSelectsOverMouseApps === false) {
        this.forwarded = button;
        this.lastMoveCell = "";
        this.report("down", button, event);
        return;
      }
      if (event.detail < 2) {
        this.clearSelection();
        this.pendingPress = event;
        return;
      }
    }
    if (button !== "left") return;
    const mode: DragMode = event.detail >= 3 ? "line" : event.detail === 2 ? "word" : "char";
    this.beginDrag(mode, event, event.shiftKey && !!this.selection && mode === "char");
  }

  private onMouseMove(event: MouseEvent): void {
    this.pointer = { x: event.clientX, y: event.clientY };
    if (this.pendingPress) {
      const press = this.pendingPress;
      if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < DRAG_THRESHOLD_PX) return;
      this.pendingPress = null;
      this.beginDrag("char", press, false);
    }
    if (this.drag) {
      const { x, y } = this.drag;
      if (!this.drag.moved && Math.hypot(event.clientX - x, event.clientY - y) < DRAG_THRESHOLD_PX) return;
      this.drag.moved = true;
      this.extendDrag(event.clientX, event.clientY);
      this.updateEdgeScroll();
      return;
    }
    const inside = this.element.contains(event.target as Node | null);
    if (this.tracking() !== MOUSE_MODE.OFF && this.rows.length > 0 && (this.forwarded || inside)) {
      const { row, col } = this.clampedCell(event);
      const key = `${row},${col}`;
      if (key !== this.lastMoveCell) {
        this.lastMoveCell = key;
        this.report("move", this.forwarded ?? "none", event);
      }
    }
    if (!inside) this.pointer = null;
    this.updateHover();
  }

  private onMouseUp(event: MouseEvent): void {
    const button = BUTTONS[event.button];
    if (this.forwarded && button === this.forwarded) {
      this.report("up", button, event);
      this.forwarded = null;
      return;
    }
    if (button !== "left") return;
    const press = this.pendingPress;
    if (press) {
      this.pendingPress = null;
      this.report("down", "left", press);
      this.report("up", "left", event);
      void this.activateLink(event.clientX, event.clientY);
      return;
    }
    if (!this.drag) return;
    const clicked = this.drag.mode === "char" && !this.drag.moved && !this.selection;
    this.endDrag();
    if (clicked && this.element.contains(event.target as Node | null)) {
      void this.activateLink(event.clientX, event.clientY);
    }
    this.updateHover();
  }

  private onContextMenu(event: MouseEvent): void {
    if (event.target === this.badge) return;
    if (this.options.rightClickSelectsWord && this.rows.length > 0) {
      const point = this.pointAt(event.clientX, event.clientY, false);
      const span =
        this.selection && selectedColumns(this.selection, point.line, this.cols, this.lookup(point.line)?.cells);
      if (!span || point.col < span[0] || point.col >= span[1]) this.setSelection(this.unitAt("word", point));
    }
    // The native menu acts on the focused field, so put the selection under it.
    if (this.selectionText) {
      const rect = this.element.getBoundingClientRect();
      this.mirrorSelection();
      Object.assign(this.textarea.style, {
        left: `${event.clientX - rect.left - 10}px`,
        top: `${event.clientY - rect.top - 10}px`,
        width: "20px",
        height: "20px",
        zIndex: "1",
        pointerEvents: "auto",
      });
    }
  }

  private onWheel(event: WheelEvent): void {
    if (event.ctrlKey || !this.frame || this.rows.length === 0) return; // Ctrl is pinch zoom.
    // macOS turns Shift+wheel into horizontal scrolling.
    const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
    if (delta === 0) return;
    event.preventDefault();
    const unit =
      event.deltaMode === 1 ? 1 : event.deltaMode === 2 ? this.rows.length : this.metrics.dpr / this.metrics.height;
    const lines = -delta * unit * (this.options.scrollSensitivity ?? 1);
    if (Math.sign(lines) !== Math.sign(this.wheelRemainder)) this.wheelRemainder = 0;
    this.wheelRemainder += lines;
    const whole = Math.trunc(this.wheelRemainder);
    if (whole === 0) return;
    this.wheelRemainder -= whole;

    const count = Math.min(Math.abs(whole), this.rows.length);
    // On the primary screen, apps that enable mouse tracking for clicks still rely on
    // terminal scrollback for wheel scrolling; only alternate-screen apps own the wheel.
    const local = event.shiftKey || event.altKey || !this.frame.altScreen;
    if (this.tracking() > MOUSE_MODE.X10 && !local) {
      for (let i = 0; i < count; i++) this.report("down", whole > 0 ? "wheelUp" : "wheelDown", event);
    } else if (this.frame.altScreen && this.frame.mouseMode & MOUSE_MODE.ALT_SCROLL && !local && !this.options.disableStdin) {
      const prefix = this.frame.appCursorKeys ? "\x1bO" : "\x1b[";
      this.sendInput((prefix + (whole > 0 ? "A" : "B")).repeat(count));
    } else this.options.onScroll?.(whole);
  }

  private onPasteEvent(event: ClipboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.resetTextarea();
    if (this.options.disableStdin) return;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    this.clearSelection();
    if (this.frame && this.frame.viewportOffset > 0) this.scrollToBottom();
    if (this.options.onPaste) this.options.onPaste(text);
    else this.paste(text);
  }

  // -------------------------------------------------------------- textarea

  private mirrorSelection(): void {
    this.textarea.value = this.selectionText;
    this.textarea.select();
  }

  /** Empty and invisible, parked where IME windows should open. */
  private resetTextarea(): void {
    this.textarea.value = "";
    this.textarea.style.cssText =
      "position:absolute;left:0;top:0;width:1px;height:1em;padding:0;margin:0;border:0;outline:0;resize:none;" +
      "overflow:hidden;white-space:pre;opacity:0;pointer-events:none;z-index:-1";
    this.textarea.style.font = `${this.font.fontWeight} ${this.font.fontSize}px ${this.font.fontFamily}`;
    this.positionTextarea();
  }

  private positionTextarea(): void {
    if (!this.frame || this.frame.cursorRow === CURSOR_HIDDEN_ROW) return;
    const { width, height, dpr } = this.metrics;
    this.textarea.style.left = `${(this.frame.cursorCol * width) / dpr}px`;
    this.textarea.style.top = `${(this.frame.cursorRow * height) / dpr}px`;
    this.textarea.style.lineHeight = `${height / dpr}px`;
    this.textarea.style.height = `${height / dpr}px`;
  }

  private showComposition(text: string): void {
    const { width, dpr } = this.metrics;
    const cells = splitCells(text, 0xffff).reduce((sum, cell) => sum + cell.width, 0);
    Object.assign(this.textarea.style, {
      opacity: "1",
      zIndex: "1",
      width: `${((cells + 1) * width) / dpr}px`,
      color: cssColor(this.theme.foreground),
      background: cssColor(this.theme.background.rgb),
      textDecoration: "underline",
    });
  }

  // ----------------------------------------------------------------- badge

  private styleBadge(): void {
    const { foreground, background } = this.theme;
    this.badge.style.cssText =
      "position:absolute;right:12px;bottom:12px;z-index:2;min-height:28px;padding:4px 12px;border-radius:14px;" +
      "font:500 12px system-ui,sans-serif;cursor:pointer;" +
      `color:${cssColor(foreground)};background:${cssColor(mixRgb(background.rgb, foreground, 0.14))};` +
      `border:1px solid ${cssColor(mixRgb(background.rgb, foreground, 0.35))}`;
    this.updateBadge();
  }

  private updateBadge(): void {
    this.showBadge(this.options.showScrollBadge !== false && !!this.frame && this.frame.viewportOffset > 0);
  }

  private showBadge(visible: boolean): void {
    this.badge.style.display = visible ? "block" : "none";
  }

  // ------------------------------------------------------------- listeners

  private listen(): void {
    const { signal } = this.abort;
    const { element, textarea, doc, win } = this;
    const on = { signal };

    element.addEventListener("mousedown", (e) => this.onMouseDown(e), on);
    element.addEventListener("contextmenu", (e) => this.onContextMenu(e), on);
    element.addEventListener("wheel", (e) => this.onWheel(e), { signal, passive: false });
    element.addEventListener("mouseleave", () => {
      this.pointer = null;
      this.updateHover();
    }, on);
    // On the document, so drags continue outside the terminal.
    doc.addEventListener("mousemove", (e) => {
      if (this.drag || this.pendingPress || this.forwarded || element.contains(e.target as Node | null)) {
        this.onMouseMove(e);
      }
    }, on);
    doc.addEventListener("mouseup", (e) => this.onMouseUp(e), on);
    win.addEventListener("blur", () => {
      this.endDrag();
      this.forwarded = null;
    }, on);
    this.badge.addEventListener("click", () => {
      this.scrollToBottom();
      this.focus();
    }, on);

    textarea.addEventListener("keydown", (e) => this.onKeyDown(e), on);
    textarea.addEventListener("paste", (e) => this.onPasteEvent(e), on);
    // Tells WebKit's native Copy menu item that there is something to copy.
    textarea.addEventListener("beforecopy", (e) => {
      if (this.selectionText) e.preventDefault();
    }, on);
    textarea.addEventListener("copy", (e) => {
      if (!this.selectionText || !e.clipboardData) return;
      e.clipboardData.setData("text/plain", this.selectionText);
      e.preventDefault();
      this.resetTextarea();
    }, on);
    textarea.addEventListener("compositionstart", () => {
      this.composing = true;
      this.positionTextarea();
      this.showComposition("");
    }, on);
    textarea.addEventListener("compositionupdate", (e) => this.showComposition(e.data), on);
    textarea.addEventListener("compositionend", (e) => {
      this.composing = false;
      this.resetTextarea();
      this.sendTyped(e.data);
    }, on);
    // Dictation, the emoji picker and dead keys arrive here rather than as keys.
    textarea.addEventListener("input", (e) => {
      if (this.composing || (e as InputEvent).isComposing) return;
      const text = textarea.value;
      this.resetTextarea();
      this.sendTyped(text);
    }, on);
    textarea.addEventListener("focus", () => this.onFocusChange(true), on);
    textarea.addEventListener("blur", () => this.onFocusChange(false), on);
    // Web fonts change the cell size when they arrive.
    if (this.options.autoFit !== false) {
      doc.fonts?.addEventListener("loadingdone", () => this.remeasure(), on);
    }
    signal.addEventListener("abort", () => {
      if (this.dprQuery) this.dprQuery.onchange = null;
    });
  }

  private onFocusChange(focused: boolean): void {
    if (this.focused === focused || this.disposed) return;
    this.focused = focused;
    if (this.frame?.focusEvents) this.sendInput(focused ? "\x1b[I" : "\x1b[O");
    if (this.selection) this.refresh();
    this.restartBlink();
  }
}
