/** Selection geometry and text extraction, independent of the DOM. */

export interface SelectionLine {
  /** One entry per column; `""` marks a wide character's second column. */
  cells: readonly string[];
  /** Continues the previous line. */
  wrapped: boolean;
}

/**
 * A boundary between columns. `line` is absolute: 0 is the oldest scrollback
 * line, so a selection stays on its text while the viewport scrolls.
 */
export interface SelectionPoint {
  line: number;
  col: number;
}

export interface SelectionRange {
  start: SelectionPoint;
  /** `col` is exclusive. */
  end: SelectionPoint;
}

export type LineLookup = (line: number) => SelectionLine | undefined;

export const DEFAULT_WORD_SEPARATORS = " ()[]{}',\"`│|<>";

export function comparePoints(a: SelectionPoint, b: SelectionPoint): number {
  return a.line - b.line || a.col - b.col;
}

/** Smallest range covering both. */
export function unionRange(a: SelectionRange, b: SelectionRange): SelectionRange {
  return {
    start: comparePoints(a.start, b.start) <= 0 ? a.start : b.start,
    end: comparePoints(a.end, b.end) >= 0 ? a.end : b.end,
  };
}

export function isEmptyRange(range: SelectionRange): boolean {
  return comparePoints(range.start, range.end) >= 0;
}

/** Selected columns of `line` as [start, end), widened so wide characters are never split. */
export function selectedColumns(
  range: SelectionRange,
  line: number,
  cols: number,
  cells?: readonly string[],
): [number, number] | null {
  if (line < range.start.line || line > range.end.line) return null;
  let start = line === range.start.line ? Math.min(range.start.col, cols) : 0;
  let end = line === range.end.line ? Math.min(range.end.col, cols) : cols;
  if (cells && start < end) {
    if (cells[start] === "" && start > 0) start--;
    if (end < cols && cells[end] === "") end++;
  }
  return start < end ? [start, end] : null;
}

/**
 * Selected text. Soft-wrapped lines join without a newline; trailing blanks are
 * dropped at every hard line end.
 */
export function extractSelectionText(
  range: SelectionRange,
  cols: number,
  getLine: LineLookup,
): { text: string; complete: boolean } {
  let text = "";
  let complete = true;
  for (let n = range.start.line; n <= range.end.line; n++) {
    const line = getLine(n);
    if (!line) complete = false;
    const span = line && selectedColumns(range, n, cols, line.cells);
    let part = span ? line.cells.slice(span[0], span[1]).join("") : "";
    const continues = n < range.end.line && getLine(n + 1)?.wrapped === true;
    if (!continues) part = part.replace(/[ \u00a0]+$/, "");
    text += part;
    if (n < range.end.line && !continues) text += "\n";
  }
  return { text, complete };
}

/** The word, blank run or single separator at a cell, following soft wraps. */
export function wordRangeAt(
  point: SelectionPoint,
  cols: number,
  getLine: LineLookup,
  separators = DEFAULT_WORD_SEPARATORS,
): SelectionRange {
  const classAt = (line: number, col: number): "word" | "blank" | "separator" => {
    const cells = getLine(line)?.cells;
    let char = cells?.[col] ?? " ";
    if (char === "" && col > 0) char = cells![col - 1]!;
    if (char === " ") return "blank";
    return separators.includes(char) ? "separator" : "word";
  };
  const kind = classAt(point.line, point.col);
  let { line, col } = point;
  let endLine = line;
  let endCol = col;
  if (kind !== "separator") {
    for (;;) {
      let line2 = line;
      let col2 = col - 1;
      if (col2 < 0) {
        if (!getLine(line)?.wrapped || !getLine(line - 1)) break;
        line2 = line - 1;
        col2 = cols - 1;
      }
      if (classAt(line2, col2) !== kind) break;
      line = line2;
      col = col2;
    }
    for (;;) {
      let line2 = endLine;
      let col2 = endCol + 1;
      if (col2 >= cols) {
        if (!getLine(endLine + 1)?.wrapped) break;
        line2 = endLine + 1;
        col2 = 0;
      }
      if (classAt(line2, col2) !== kind) break;
      endLine = line2;
      endCol = col2;
    }
  }
  return { start: { line, col }, end: { line: endLine, col: endCol + 1 } };
}

/** The whole logical line at `line`, following soft wraps. */
export function lineRangeAt(line: number, cols: number, getLine: LineLookup): SelectionRange {
  let first = line;
  while (getLine(first)?.wrapped && getLine(first - 1)) first--;
  let last = line;
  while (getLine(last + 1)?.wrapped) last++;
  return { start: { line: first, col: 0 }, end: { line: last, col: cols } };
}
