# clackterm-web

A terminal surface that paints CTRM v1 binary frames on one Canvas2D element. No runtime dependencies.

```ts
import { ClackTermSurface, PARETO_DARK } from "clackterm-web";

const term = new ClackTermSurface(container, {
  theme: PARETO_DARK,
  fontSize: 13,
  onData: (data) => writeToPty(data),
  onResize: (cols, rows) => engine.resize(cols, rows),
  onScroll: (lines) => engine.scrollViewport(lines),
  onSnapBottom: () => engine.snapToBottom(),
});
term.fit();
term.applyFrame(frameBytes);
```

The package exports TypeScript source for bundlers. `npm run build` writes plain ES modules to `dist/`, exported as `clackterm-web/dist`.

## Behaviour worth knowing

- **Scroll direction.** `onScroll` is positive when scrolling up into history, matching the engine's `scroll_viewport`.
- **Resize.** The constructor makes no callbacks. `onResize` fires from `fit()`, which also runs when the container, fonts or pixel ratio change unless `autoFit` is false.
- **Paste.** `onPaste` takes over delivery: when it is set, the surface sends nothing itself. Call `term.paste(text)` for the built-in wrapping. Bracketed pastes containing control bytes other than Tab, CR and LF are refused through `onPasteRefused`.
- **Selection.** Ranges use absolute lines, where 0 is the oldest scrollback line. `selectAll()` covers the viewport. A selection clears when the application overwrites its text. `getSelectionRange().complete` is false when some selected lines were never on screen; fetch those with the engine's `extract_range_text`.
- **Mouse applications.** Plain clicks go to the application and plain drags select text. Set `dragSelectsOverMouseApps: false` to forward drags. Shift, or Option on macOS, always selects.
- **OSC 8 links.** Frames mark linked cells but carry no address, so supply `resolveHyperlink(row, col)` backed by the engine's `hyperlink_at`. Only `http`, `https`, `file` and `mailto` links open.
- **Modified Enter.** Shift+Enter sends CSI-u only when the frame sets `KITTY_KEYBOARD`. Set `modifiedEnterAsCsiU: true` to send it always, for example behind tmux.
- **Transparency.** `allowTransparency` leaves the default background unpainted. A theme background with partial alpha is painted as a tint.
- **Cursor.** Frame style 0 is also the engine's default, so `cursorStyle` and `cursorBlink` apply to it. Any other style comes from the application.
- **Missed frames.** `onFrameGap` reports a skipped sequence number; request a full snapshot. Deltas older than the current frame are dropped.
- **Blinking text** (SGR 5) is drawn steady.

## Checks

```sh
npm install
npm run check                # types and unit tests
npm run build:browser-check  # then serve this folder and open tests/browser/index.html
```

The browser page shows `PASS` or lists each failed check. Unit tests need Node 22.18 or newer.

## Benchmark

Decoding and painting of frames from the engine, compared with another version of this package:

```sh
mkdir -p dist/bench
(cd ../engine/bench && clack run -- dump ../../web/dist/bench)
BASE=/path/to/other/web/src/index.ts npm run build:bench   # then open tests/bench/index.html
```

In the page's console, `bench("dense")` times one kind of frame (`plain`, `mixed`, `dense`, `wide`, or all without a name) and `pixels()` counts the values in which the pictures of the two versions differ.
