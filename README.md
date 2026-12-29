# ClackTerm

A native macOS Liquid Glass terminal in 1 MB — **10.6× faster than xterm.js** on plain text, **7.2× faster** on dense truecolor, and **3.0× faster** on CJK and box drawing.

[Benchmarks](app/BENCHMARKS.md) · [Engine](engine/README.md) · [Surface](web/README.md) · [Releases](https://github.com/michael-berardi/clackterm/releases) · [Changelog](CHANGELOG.md)

![ClackTerm 0.2.0 with macOS Liquid Glass chrome, two tabs, three panes, pixel-aligned box drawing, CJK glyphs, and floating scrollback search](app/screenshot.png)

**1.0 MB** for the complete signed `.app` bundle (iTerm2 is 277 MB). **1,629 MB/s** native VT throughput in zero-dependency [Clack](https://github.com/michael-berardi/clack). **8 MB** of added memory across seven more tabs. Built as a standalone macOS app on [Bezel](https://github.com/michael-berardi/bezel) using the system WebKit — no bundled Chromium, no runtime dependencies — and embeddable in any host app.

## Benchmarks

Engine throughput against stock `@xterm/headless` 6.0.0 on the same 32 MiB inputs (Apple M5 Max, macOS 27.0.1, December 26, 2026; middle of 3 medians of 11 interleaved runs each):

| Output | ClackTerm 0.2.0 | xterm.js 6.0.0 | Speedup |
|---|---:|---:|---:|
| Plain text | **1,629 MB/s** | 153 MB/s | **10.6× faster** |
| Mixed build logs and color listings | **814 MB/s** | 128 MB/s | **6.4× faster** |
| Dense per-character truecolor + cursor moves | **1,164 MB/s** | 161 MB/s | **7.2× faster** |
| Wide CJK, box-drawing, and block characters | **802 MB/s** | 270 MB/s | **3.0× faster** |

| App & renderer | Measured |
|---|---:|
| `ClackTerm.app`, Apple silicon | 1.0 MB (vs. 277 MB for iTerm2) |
| CTRM dirty-row frame encoding | 1,173–2,326 MB/s (up to 26.9 GB/s unchanged) |
| Web Canvas2D decode + paint (120×40 @ 2×) | 0.43 ms plain · 0.50 ms mixed · 0.71 ms wide |
| Memory with 1 tab → 8 tabs (WebKit included) | 227 MB → 235 MB (+8 MB for 7 tabs) |

[Full methodology, CTRM frame metrics, and web renderer timings](app/BENCHMARKS.md)

## Why ClackTerm

- **macOS Liquid Glass UI.** Translucent `hudWindow` vibrancy spans the entire window as one sheet of glass, with a per-theme opacity slider (50–100%), frosted capsule tabs, hairline split dividers, and floating appearance and search pills.
- **Authoritative bottom-pin.** Scroll up and your reading position stays locked while output streams underneath. Click **Snap to bottom**, press `Cmd+Down`, or start typing to jump straight back to the newest line.
- **Primary-screen mousewheel that always works.** Mousewheel scrolling stays attached to scrollback on primary-screen apps that enable click tracking, while clicks still reach the app and alternate-screen TUIs keep full mouse reporting.
- **Zero-flicker synchronized frames.** DEC mode 2026 holds partial redraws until the frame completes, so TUIs paint whole pictures instead of half-erased screens.
- **Pixel-exact geometry.** Box-drawing, block, and Braille glyphs render geometrically on the canvas — crisp joins with zero font seams.
- **Full-scrollback search.** The native engine searches all 10,000 lines of ring-buffer scrollback per pane.
- **Clipboard privacy by default.** Programs can write with OSC 52, never read. [Security](SECURITY.md)

## Install

Requires macOS 14 or later on Apple silicon.

Download the signed and notarized **`ClackTerm-<version>-macos-arm64.dmg`** (or `.zip`) from the [latest release](https://github.com/michael-berardi/clackterm/releases/latest) and drag **ClackTerm.app** to **Applications**.

To build and install from source (needs Apple Command Line Tools, [Clack](https://github.com/michael-berardi/clack) 0.10.12+, [Bezel](https://github.com/michael-berardi/bezel) 0.7.12+, and Node 22.18+):

```sh
git clone https://github.com/michael-berardi/clackterm.git
cd clackterm
make install
```

This installs `ClackTerm.app` into `/Applications` and links `clackterm` into `~/.local/bin` (override with `APPDIR=~/Applications`). Run `make dmg` to build a drag-to-Applications disk image. [Updates](docs/updates.md)

## First use

Open ClackTerm and your login shell starts in your home folder.

| Keys | Action |
|---|---|
| `Cmd+T`, `Cmd+W` | New tab, close pane or tab |
| `Cmd+D`, `Shift+Cmd+D` | Split right, split down |
| `Option+Cmd+Arrow` | Move between panes |
| `Cmd+F` | Find across all scrollback |
| `Cmd+,` | Appearance, themes, opacity, and text size |
| `Cmd+Up`, `Cmd+Down` | Top of scrollback, snap to bottom |

## Architecture

Three decoupled layers, each usable independently:

- **[engine/](engine/README.md)** — Zero-dependency Clack VT100/xterm/UTF-8/WCWidth emulator with bulk ASCII runs, 3-byte UTF-8 fast paths, flat width tables, reflowing ring-buffer scrollback, and compact `CTRM` dirty-row binary frames.
- **[web/](web/README.md)** — Zero-dependency TypeScript Canvas2D surface with batched CJK/kana text drawing, cached geometric glyphs, scaled background rasterization, selection, OSC 8 links, and CSI-u/SGR input encoding.
- **app/** — Standalone macOS Bezel desktop application (`ClackTerm.app`) with PTY sessions, tabs, splits, Liquid Glass chrome, search, and themes.

[UltraTerm](https://paretocybernetics.com/software/?product=ultraterm) embeds `engine/` and `web/` directly in its multi-terminal workspace. Any host can do the same:

```ts
const term = new ClackTermSurface(container, {
  onData: (data) => writeToShell(data),
  onResize: (cols, rows) => engine.resize(cols, rows),
});
term.applyFrame(frame);
```

## Scope

ClackTerm focuses on text, truecolor, box/block/Braille geometry, links, mouse, and keyboard protocols. Inline graphics protocols (Sixel, Kitty graphics) and colored underlines are out of scope; Kitty keyboard protocol implements flag 1.

## Privacy

- ClackTerm collects no telemetry, requires no account, and sends no crash reports. Scrollback stays strictly in memory.
- Update checks query GitHub Releases at most once per day without any identifier and can be turned off from the app menu.
- Nothing is downloaded or installed automatically without confirmation.
- Full details are in [PRIVACY.md](PRIVACY.md).

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE) and [Contributing](CONTRIBUTING.md). Built at [Pareto Cybernetics](https://paretocybernetics.com).
