/** Independent CTRM v1 encoder used as the test fixture. */
export interface RunSpec {
  col: number;
  cells?: number;
  text: string;
  fg?: number;
  bg?: number;
  attrs?: number;
}
export interface RowSpec {
  row: number;
  wrapped?: boolean;
  runs: RunSpec[];
}
export interface FrameSpec {
  flags?: number;
  mouse?: number;
  cursorStyle?: number;
  cols: number;
  rows: number;
  cursor?: [number, number];
  scrollback?: number;
  offset?: number;
  seq?: number;
  session?: string;
  title?: string;
  extra?: number;
  lines: RowSpec[];
}

export function encodeFrame(f: FrameSpec): Uint8Array {
  const utf8 = (s: string): number[] => [...new TextEncoder().encode(s)];
  const out: number[] = [];
  const u16 = (n: number): void => void out.push(n & 0xff, (n >>> 8) & 0xff);
  const u32 = (n: number): void => {
    u16(n & 0xffff);
    u16(n >>> 16);
  };
  const session = utf8(f.session ?? "");
  const title = utf8(f.title ?? "");
  out.push(...utf8("CTRM"), 1, f.flags ?? 0x0d, f.mouse ?? 0, f.cursorStyle ?? 0);
  u16(f.cols);
  u16(f.rows);
  u16(f.cursor?.[0] ?? 0);
  u16(f.cursor?.[1] ?? 0);
  u32(f.scrollback ?? 0);
  u32(f.offset ?? 0);
  u32(f.seq ?? 1);
  u16(f.lines.length);
  u16(session.length);
  u16(title.length);
  u16((f.extra ?? 0) | (f.title === undefined ? 0 : 1));
  out.push(...session, ...title);
  for (const line of f.lines) {
    u16(line.row);
    out.push((line.wrapped ? 1 : 0) | (line.runs.length ? 0 : 2));
    u16(line.runs.length);
    for (const run of line.runs) {
      const text = utf8(run.text);
      u16(run.col);
      u16(run.cells ?? [...run.text].length);
      u32(run.fg ?? 0);
      u32(run.bg ?? 0);
      u16(run.attrs ?? 0);
      u16(text.length);
      out.push(...text);
    }
  }
  return Uint8Array.from(out);
}
