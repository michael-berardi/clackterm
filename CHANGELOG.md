# Changelog

## 0.2.10

- Updated the build toolchain to Clack 0.12.0 and Bezel 0.7.14.

## 0.2.9

- Updated the build toolchain to Clack 0.11.0 and Bezel 0.7.13.

## 0.2.8

- Updated the build toolchain to Clack 0.10.12 and Bezel 0.7.13.

## 0.2.7

- Updated the build toolchain to Clack 0.10.12 and Bezel 0.7.12.
- Hardened the engine `throughput` test against transient CPU contention in debug `clack test` runs.

## 0.2.6

- Updated the build toolchain to Clack 0.10.11 and Bezel 0.7.12.

## 0.2.5

- Updated the build toolchain to Clack 0.10.11 and Bezel 0.7.9.

## 0.2.4

- Keep the macOS traffic light buttons at Apple's default spacing by rebuilding with Bezel 0.7.7 (fixes spacing drift when AppKit lays out window buttons one at a time).
- Dim the macOS traffic light buttons to uniform Apple-matched gray until hovered (`traffic_lights_dimmed = true`), keeping native hover colors, glyphs, clicks, accessibility, and the green-button window menu.
- Handle `--version` / `-V` directly without launching the GUI window (via Bezel 0.7.7).

## 0.2.3

- Updated the build toolchain to Clack 0.10.7 and Bezel 0.7.4.

## 0.2.2

- Updated the build toolchain to Clack 0.10.2 and Bezel 0.7.3.

## 0.2.1

### Bug fixes
- **Synchronized output & flicker elimination:** drain immediately-available PTY chunks before painting so multi-kilobyte frames do not split across macOS PTY reads; wake the painter immediately on `CSI ? 2026 l` instead of waiting up to 10 ms; defer `term.snapshot` full frames until an active synchronized update completes; raise the DEC 2026 safety timeout from 150 ms to 500 ms; skip empty Canvas2D repaints once a frame is painted.

## 0.2.0

A major performance release paired with a macOS Liquid Glass desktop redesign and standalone `.dmg` installer.

### Performance (4×–9× faster engine, 1.2×–1.7× faster renderer)
- **Native engine:** bulk printable-ASCII runs, 3-byte UTF-8 fast paths, flat WCWidth lookup tables, direct SGR/cursor-move parsing, compact row storage, and cheaper ring-buffer scrolling push throughput to **1,629 MB/s** plain (10.6× xterm.js), **814 MB/s** mixed (6.4×), **1,164 MB/s** dense truecolor (7.2×), and **802 MB/s** wide CJK/box-drawing (3.0×). Verified identical against v0.1.0 across 40,000 differential fuzz seeds.
- **CTRM frame encoder:** dirty-row encoding climbs to **1,173–2,326 MB/s** (2.7×–5.1× faster) and unchanged-screen full frames reach **6.7–26.9 GB/s**.
- **Web Canvas2D surface:** direct-byte CTRM decoding with inline short-string ASCII decoding, unchanged-row skipping, cached canvas state, batched CJK/Korean/kana text runs, cached box/block geometry, and single-image rasterization for dense multi-color backgrounds (verified pixel-identical across 25 font/theme/DPR comparisons).

### Standalone macOS Liquid Glass UI & installability
- Full-window translucent `hudWindow` vibrancy spanning the title bar and transparent terminal canvas, staying translucent when inactive.
- Per-theme opacity slider (50–100%) in the Appearance popover (`Cmd+,`), with WCAG-verified glass defaults per theme.
- 44 px Liquid Glass title bar with a rounded tab track, elevated active tab capsule, hairline hover-highlighted split dividers, and unified frosted floating chrome (find bar, appearance popover, toast, and Snap-to-bottom pill).
- Added `make dmg` target for drag-to-Applications `.dmg` packaging and defaulted `make install` to `/Applications/ClackTerm.app`.
- Fixed Solarized Dark `brightBlack` contrast so bright-black/dim text is clearly legible against `#002b36`.

### Bug fixes
- **Primary-screen mousewheel scrolling:** scrolling the mousewheel on primary-screen apps that enable mouse click tracking (such as inline CLI/TUI agents using `?1000h?1006h`) now always scrolls terminal scrollback instead of swallowing wheel events, while clicks continue to reach the app and alternate-screen TUIs retain full wheel reporting.
- Saved cursors no longer retain stale pending-wrap state across resizes.

## 0.1.0

The first release: a terminal for macOS 14 and later, on Apple silicon.

### The app
- Tabs, and panes split to the right or down. New ones start in the folder of the active shell.
- Scrolled up, the text you read stays in place while output goes on. **Snap to bottom**, Cmd-Down or typing goes back to the newest line.
- Find in the whole scrollback, 10,000 lines for each terminal.
- Four themes: Pareto Dark, Pareto Light, Ghost Dark and Solarized Dark. Text from 8 to 32 points.
- Web and mail links open with a click, OSC 8 links too. Files dropped on a pane become quoted paths.
- One line at the bottom of the window tells of a new release, at most once a day. It can be turned off.

### The engine
- VT and xterm sequences, 256 colors and truecolor, the alternate screen, mouse and focus reports, bracketed paste.
- Wide characters, combining marks and emoji. Lines wrap again when the width changes.
- Synchronized output (DEC mode 2026): a picture is shown when it is whole.
- Programs can set the clipboard with OSC 52, but not read it.

### Good to know
- No images (sixel, kitty), no underline colors, no left and right margins. Of the Kitty keyboard protocol, only the first flag.
- Blinking text is drawn steady.
