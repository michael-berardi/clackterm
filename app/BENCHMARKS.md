# Benchmarks

ClackTerm 0.1.0, measured on December 26, 2026 on an Apple M5 Max with macOS 27.0.1, Clack 0.10.0, Bezel 0.7.2 and Node 22.23.5. Other work was running on the Mac. MB and KB are decimal.

## Engine throughput

Both emulators read the same four files of 32 MiB, in parts of 64 KiB, into a new terminal of 120 by 40. 11 runs each, one process for all runs. Nothing is painted. ClackTerm's engine is a release build with the app's 10,000 lines of scrollback. xterm.js is `@xterm/headless` 6.0.0 in Node with its default settings, which keep 1,000 lines.

| Input | ClackTerm median (min to max) | xterm.js median (min to max) |
|---|---:|---:|
| Plain: numbered lines of English text | 326.4 MB/s (299.9 to 352.7) | 173.7 MB/s (154.6 to 182.2) |
| Mixed: a build log, a colored listing, a box and plain lines in turn | 216.7 MB/s (207.5 to 219.3) | 142.1 MB/s (131.0 to 145.6) |
| Dense: a cursor move, then a truecolor and a 256-color change for every character | 200.9 MB/s (191.0 to 217.2) | 151.7 MB/s (145.0 to 162.8) |
| Wide: Chinese, Japanese, Korean, box and block characters | 113.3 MB/s (111.7 to 115.3) | 294.2 MB/s (284.0 to 314.2) |

The series was run three times. This is the first one, and the best of the three for xterm.js on every input but Dense, where it reached 160.9 MB/s in the second. ClackTerm's medians in the other two were 336.1 and 336.6, 214.4 and 215.4, 201.9 and 204.8, 115.3 and 110.7 MB/s.

## Size

| | Bytes |
|---|---:|
| `ClackTerm.app` of the release, all files, arm64 | 974,263 |
| `clackterm` of the release, the program with its page | 808,160 |
| `ClackTerm.app` from `make bundle`, all files, arm64 | 954,434 |
| `clackterm` from `make build` | 794,488 |
| iTerm2 3.7.9, all files, arm64 and x86-64 | 277,466,133 |

The release is larger than your own build by its Developer ID signature and Apple's notarization ticket.

## Start and memory

The app ran headless at 960 by 620 with `/bin/sh` and an empty home folder.

- **Start:** from starting the process to the shell's prompt in the page, median 261 ms (226 to 300) in 20 runs after one that is not counted.
- **Memory:** physical footprint, as in Activity Monitor, about 8 seconds after the start with idle shells. Medians of 3 runs.

| | 1 tab | 8 tabs |
|---|---:|---:|
| ClackTerm's own process | 23.3 MB | 24.7 MB |
| With its 3 WebKit processes | 227.0 MB | 234.7 MB |
| Resident size of ClackTerm's own process | 95.7 MB | 89.3 MB |

The resident size counts shared system libraries and changes with what macOS keeps loaded; it does not grow with the tabs.

## Build

`make build`, medians of 5 runs, with the npm packages installed.

| | Time |
|---|---:|
| Empty compiler cache, all output deleted, the `pty` package downloaded | 4.3 s (4.0 to 5.7) |
| After an edit of the native code | 2.9 s (2.6 to 6.4) |
