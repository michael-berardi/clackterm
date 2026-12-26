# clackterm

Terminal emulator engine in Clack, without dependencies: bytes of a program in; CTRM frames, text and answers out.

```
let mut term = clackterm::Terminal::new(120, 40, 10000);
let result = term.feed(&bytes);          // from the program
write_to_program(&result.responses);     // answers to its questions
if term.has_ready_frame() {
    send(&term.encode_frame("pane-1", false));
}
```

- **Frames.** `encode_frame(id, true)` has every row, `false` only those that look different since the last frame. While a program draws with DEC mode 2026, `has_ready_frame()` is false and `encode_frame(id, false)` returns an empty list. A full frame then shows the last finished picture. The hold ends with `CSI ? 2026 l`, a resize, or after 500 ms, so ask `has_ready_frame()` again after that time even if no bytes arrive.
- **Viewport.** `scroll_viewport`, `scroll_to_offset` and `snap_to_bottom`. Offset 0 follows new output; at any other offset the text in view stays in place.
- **Rows** of `extract_range_text` and `search` count from the top of the live screen: 0 is its first row, -1 the newest row of the scrollback. Row `v` of the viewport is `v - viewport_offset()`. End columns are exclusive. `hyperlink_at` takes a row of the viewport.
- **Theme.** After `set_theme_bg`, send `take_responses()` to the program: it may have asked for news of the color scheme (mode 2031).
- **Clipboard.** OSC 52 can set it (`clipboard_set`). Requests to read it get no answer.
- **Not there.** Images (sixel, kitty), underline colors, left and right margins, and Kitty keyboard flags other than the first.

`clack test` runs the tests, `clack bench` the benchmark.

`bench/` measures throughput on files of 32 MiB, beside `@xterm/headless` with its default settings:

```sh
cd bench && mkdir -p data
clack build --release -o clackterm_bench .
./clackterm_bench gen data
./clackterm_bench feed data        # bytes read per second
./clackterm_bench frames           # CTRM frames made per second, in bytes
npm install --no-save @xterm/headless@6.0.0 && node xterm.mjs data
```
