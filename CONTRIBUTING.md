# Contributing

ClackTerm is a [Pareto Cybernetics](https://paretocybernetics.com) project,
licensed under Apache-2.0. By contributing you agree your work is released
under the same license.

## Layout

| Path | What it is |
| --- | --- |
| `engine/` | The terminal emulator in Clack, without dependencies: bytes in; frames, text and answers out. |
| `web/` | The surface in TypeScript, without runtime dependencies: paints frames on one canvas, encodes keys, mouse and pastes. |
| `app/src/` | Shells on pseudo-terminals, one engine for each, and the thread that sends their frames. |
| `app/native/`, `app/c/` | The connection to Bezel's window, and what macOS knows about a process. |
| `app/web/` | Tabs, panes, find and themes. |
| `app/tests/` | A test that drives the built app without showing a window. |

`engine/` and `web/` know nothing of each other but the frame format, CTRM. A
change of the format lands in both, with a test on each side.

## Build

You need macOS 14 or later with Apple's command line tools,
[Clack](https://github.com/michael-berardi/clack) 0.10.12 or later,
[Bezel](https://github.com/michael-berardi/bezel) 0.7.13 or later, and Node 22.18
or later with npm. Node is used for the page's bundler and tests only.

```sh
make build     # the program: app/build/clackterm
make bundle    # the app: app/build/ClackTerm.app
make install   # the app in /Applications, and the command in ~/.local/bin
make clean
```

The first build runs `npm ci` in `web/`. If Bezel's source is not next to its
program, set `BEZEL_SDK` to its folder.

## Test

```sh
make test
```

This builds the program and runs the engine's tests, the app's tests with real
shells, the type checks and tests of the page, and `app/tests/window.sh`: a
headless window with real shells, tabs, panes, find and themes. All of it must
pass before a change is merged. Every fix comes with a test that fails without it.

`make bench` times the engine on 1 MB of mixed output.

To look at a change without opening a window:

```sh
app/build/clackterm --headless --width 1100 --height 700 \
  --eval 'await new Promise(r => setTimeout(r, 1500))' --screenshot /tmp/clackterm.png
```

## Rules

- `engine/` and `web/` stay free of runtime dependencies.
- Output is not trusted. Whatever a program can make grow has a limit, and no text
  of the output is ever sent back as input. See [SECURITY.md](SECURITY.md).
- No listening sockets and no network requests other than the update check.
- Numbers in the README are measured on the release they stand beside. Measure them
  again when a change moves them, and keep the ones that do not flatter.
- Do not commit secrets or build output.
