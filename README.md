# ClackTerm

A complete Mac terminal in under 1 MB: tabs, split panes, truecolor and searchable scrollback, on a native engine that reads plain output 1.9× as fast as xterm.js.

[Benchmarks](app/BENCHMARKS.md) · [Engine](engine/README.md) · [Surface](web/README.md) · [Releases](https://github.com/michael-berardi/clackterm/releases) · [Changelog](CHANGELOG.md)

![ClackTerm with two tabs and three panes: truecolor and box drawing on the left, a folder listing at the top right, and find in the scrollback at the bottom right](app/screenshot.png)

**974 KB** for the whole app; iTerm2 takes 277 MB. **261 ms** from start to shell prompt. **8 MB** more memory for seven more tabs. The engine is written in [Clack](https://github.com/michael-berardi/clack) without dependencies, the window is [Bezel](https://github.com/michael-berardi/bezel) on the WebKit already in macOS, and no browser is bundled.

## Benchmarks

Engine throughput against xterm.js 6.0.0, both stock, on the same 32 MB inputs (Apple M5 Max, macOS 27.0.1, December 26, 2026; median of 11 runs):

| Output | ClackTerm 0.1.0 | xterm.js 6.0.0 | Result |
|---|---:|---:|---:|
| Plain text | **326 MB/s** | 174 MB/s | **1.9× faster** |
| Build logs and listings in color | **217 MB/s** | 142 MB/s | **1.5× faster** |
| A color change for every character | **201 MB/s** | 152 MB/s | **1.3× faster** |
| Chinese, Japanese, Korean and box drawing | 113 MB/s | **294 MB/s** | 2.6× slower |

| The app | Measured |
|---|---:|
| ClackTerm.app, Apple silicon | 974 KB |
| Memory with 1 tab, WebKit included | 227 MB |
| Memory with 8 tabs, WebKit included | 235 MB |
| Build with an empty compiler cache | 4.3 s |

[Method and every result](app/BENCHMARKS.md)

## Why ClackTerm

- **Your place stays put.** Scroll up and the text you read holds still while output goes on. Snap to bottom, or just type, to return to the newest line.
- **Whole pictures only.** Synchronized output shows a full-screen program's update when it is complete, so there is no half-drawn frame.
- **Lines that meet.** Box and block characters are drawn to the pixel, not taken from a font, so tables and borders have no gaps.
- **Find in everything.** The native engine searches all 10,000 lines of scrollback, not just what is on screen.
- **A clipboard that stays private.** Programs can set the clipboard with OSC 52. A request to read it gets no answer. [Security](SECURITY.md)
- **Testable without a window.** Run the app headless, drive real shells and save a PNG from a script or a coding agent.

## Install

Requires macOS 14 or later on Apple silicon. Download the signed and notarized app from the [latest release](https://github.com/michael-berardi/clackterm/releases/latest), unzip it and move it to Applications.

To build it yourself you also need Apple's Command Line Tools, [Clack](https://github.com/michael-berardi/clack) 0.10+, [Bezel](https://github.com/michael-berardi/bezel) 0.7.1+ and Node 22.18+.

```sh
git clone https://github.com/michael-berardi/clackterm.git
cd clackterm
make install
```

This puts the app in `~/Applications` and the `clackterm` command in `~/.local/bin`. [Updates](docs/updates.md)

## First use

Open ClackTerm and your login shell starts in your home folder.

| Keys | Action |
|---|---|
| Cmd-T, Cmd-W | New tab, close |
| Cmd-D, Shift-Cmd-D | Split right, split down |
| Option-Cmd-Arrow | Move between panes |
| Cmd-F | Find in the scrollback |
| Cmd-Up, Cmd-Down | Oldest line, newest line |

Four themes and the text size are behind the button at the top right.

## Architecture

Three parts, each usable without the next:

- **[engine/](engine/README.md)** is the emulator in Clack. Bytes of a program go in; compact binary frames with only the changed rows come out.
- **[web/](web/README.md)** is the surface in TypeScript. It paints those frames on one canvas and encodes keys, mouse and pastes, with no runtime dependencies.
- **app/** is ClackTerm itself: shells on pseudo-terminals, tabs, panes, find and themes in a Bezel window.

[UltraTerm](https://paretocybernetics.com/software/?product=ultraterm), our workspace for agents and terminals, embeds the same engine and surface in its own window and leaves `app/` out. Your app can do the same:

```ts
const term = new ClackTermSurface(container, {
  onData: (data) => writeToShell(data),
  onResize: (cols, rows) => engine.resize(cols, rows),
});
term.applyFrame(frame);
```

## Limits

ClackTerm shows no inline images (sixel, kitty) and no underline colors. Of the Kitty keyboard protocol it has the first flag.

## Privacy

- ClackTerm has no telemetry, no account and no crash reporting. Scrollback stays in memory.
- The app asks GitHub for a newer release at most once a day, without any identifier; the app menu turns it off.
- Nothing is downloaded or installed by that check.
- Full details are in [PRIVACY.md](PRIVACY.md).

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE) and [Contributing](CONTRIBUTING.md). Built at [Pareto Cybernetics](https://paretocybernetics.com).
