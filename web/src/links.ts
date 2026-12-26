/** URL detection across soft-wrapped rows and OSC 8 hyperlink hit-testing. */

import { ATTRS } from "./protocol.ts";

export interface LinkRow {
  /** One entry per column; `""` marks a wide character's second column. */
  cells: readonly string[];
  /** Continues the previous row. */
  wrapped: boolean;
}

export interface LinkSpan {
  row: number;
  startCol: number;
  /** Exclusive. */
  endCol: number;
}

export interface TerminalLink {
  url: string;
  spans: LinkSpan[];
}

const URL_PATTERN = /\b(?:https?|file):\/\/[^\s<>"'`{}|\\^\u0000-\u001f\u2500-\u259f]+/gi;
const CLOSERS: Readonly<Record<string, string>> = { ")": "(", "]": "[" };

/** Drop sentence punctuation and unbalanced closing brackets from a URL's end. */
export function trimUrl(url: string): string {
  let end = url.length;
  while (end > 0) {
    const last = url[end - 1]!;
    if (/[.,;:!?*…。，、]/.test(last)) {
      end--;
      continue;
    }
    const opener = CLOSERS[last];
    if (opener) {
      const body = url.slice(0, end);
      if (body.split(last).length > body.split(opener).length) {
        end--;
        continue;
      }
    }
    break;
  }
  return url.slice(0, end);
}

/** Find URLs in plain text. */
export function findUrls(text: string): { url: string; start: number; end: number }[] {
  if (!text.includes("://")) return [];
  const found: { url: string; start: number; end: number }[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimUrl(match[0]);
    if (/:\/\/.+/.test(url)) found.push({ url, start: match.index, end: match.index + url.length });
  }
  return found;
}

/** Links in the logical (unwrapped) line that contains `row`. */
export function linksOnLine(rows: readonly LinkRow[], row: number): TerminalLink[] {
  if (!rows[row]) return [];
  let first = row;
  while (first > 0 && rows[first]!.wrapped) first--;
  let last = row;
  while (last + 1 < rows.length && rows[last + 1]!.wrapped) last++;

  let text = "";
  const owners: { row: number; col: number }[] = [];
  for (let r = first; r <= last; r++) {
    rows[r]!.cells.forEach((cell, col) => {
      for (let i = 0; i < cell.length; i++) owners.push({ row: r, col });
      text += cell;
    });
  }
  return findUrls(text).map(({ url, start, end }) => {
    const spans: LinkSpan[] = [];
    for (let i = start; i < end; i++) {
      const at = owners[i]!;
      const span = spans[spans.length - 1];
      if (span && span.row === at.row) span.endCol = at.col + 1;
      else spans.push({ row: at.row, startCol: at.col, endCol: at.col + 1 });
    }
    return { url, spans };
  });
}

export function detectLinks(rows: readonly LinkRow[]): TerminalLink[] {
  const links: TerminalLink[] = [];
  for (let r = 0; r < rows.length; r++) {
    if (r === 0 || !rows[r]!.wrapped) links.push(...linksOnLine(rows, r));
  }
  return links;
}

export function linkAt(rows: readonly LinkRow[], row: number, col: number): TerminalLink | null {
  return (
    linksOnLine(rows, row).find((link) =>
      link.spans.some((s) => s.row === row && col >= s.startCol && col < s.endCol),
    ) ?? null
  );
}

/**
 * OSC 8 hit test: the contiguous `HAS_HYPERLINK` columns around `col`, or null.
 * Frames carry no target, so the caller asks the engine (`hyperlink_at`).
 */
export function hyperlinkSpanAt(
  runs: readonly { startCol: number; cellCount: number; attrs: number }[],
  row: number,
  col: number,
): LinkSpan | null {
  let span: LinkSpan | null = null;
  for (const run of runs) {
    const end = run.startCol + run.cellCount;
    if (!(run.attrs & ATTRS.HAS_HYPERLINK)) {
      if (span && col < span.endCol) return span;
      span = null;
    } else if (span && span.endCol === run.startCol) {
      span.endCol = end;
    } else {
      if (span && col >= span.startCol && col < span.endCol) return span;
      span = { row, startCol: run.startCol, endCol: end };
    }
  }
  return span && col >= span.startCol && col < span.endCol ? span : null;
}

/** Terminal output is untrusted: only these schemes may ever be opened. */
export function isSafeLink(url: string): boolean {
  return /^(?:https?|file|mailto):/i.test(url);
}
