# Benchmarks

ClackTerm 0.2.0, measured on December 26, 2026 on an Apple M5 Max with macOS 27.0.1, Clack 0.10.0, Bezel 0.7.2, and Node 22.23.5. MB and KB are decimal unless noted as MiB/KiB. <!-- audit: older clack -->

## Engine throughput

Both emulators read the same four 32 MiB files, in 64 KiB chunks, into a fresh 120×40 terminal with no painting. ClackTerm runs a release build with its default 10,000-line scrollback; xterm.js runs stock `@xterm/headless` 6.0.0 in Node with default settings (1,000-line scrollback). Figures are the middle of three interleaved series of 11 runs each (ClackTerm 0.1.0, ClackTerm 0.2.0, and xterm.js taking turns in the same benchmark harness).

| Input | ClackTerm 0.1.0 | ClackTerm 0.2.0 | xterm.js 6.0.0 | 0.2.0 vs xterm.js |
|---|---:|---:|---:|---:|
| Plain: numbered lines of English text | 245.9 MB/s | **1,629.3 MB/s** | 153.0 MB/s | **10.6× faster** |
| Mixed: build log, colored listing, box, and plain lines | 203.4 MB/s | **813.5 MB/s** | 127.9 MB/s | **6.4× faster** |
| Dense: cursor move + truecolor + 256-color per character | 195.3 MB/s | **1,163.8 MB/s** | 161.2 MB/s | **7.2× faster** |
| Wide: Chinese, Japanese, Korean, box, and block characters | 87.6 MB/s | **801.5 MB/s** | 269.5 MB/s | **3.0× faster** |

## CTRM binary frame encoding

Throughput of encoding dirty-row binary `CTRM` frames from the native engine (middle of three medians, MB/s of source terminal stream):

| Input | Changed rows (0.1.0 → 0.2.0) | Full frame of unchanged screen (0.1.0 → 0.2.0) |
|---|---:|---:|
| Plain | 615 → **1,670 MB/s** | 5,220 → **6,746 MB/s** |
| Mixed | 438 → **1,451 MB/s** | 2,934 → **7,841 MB/s** |
| Dense | 288 → **1,173 MB/s** | 2,001 → **26,873 MB/s** |
| Wide | 454 → **2,326 MB/s** | 2,141 → **26,564 MB/s** |

## Web Canvas2D renderer

120×40 frames decoded and painted in offscreen WebKit at 2× pixel ratio (medians of 11 rounds, verified pixel-identical across 25 font/theme/DPR comparisons):

| Input | Decode (0.1.0 → 0.2.0) | Decode + paint (0.1.0 → 0.2.0) |
|---|---:|---:|
| Plain | 4.3 → **4.1 µs** | 0.500 → **0.427 ms** |
| Mixed | 6.9 → **6.4 µs** | 0.594 → **0.500 ms** |
| Dense | 41.7 → **38.2 µs** | 6.958 → **4.625 ms** |
| Wide | 109.4 → **38.2 µs** | 1.208 → **0.708 ms** |

## Size

| Artifact | Bytes |
|---|---:|
| `ClackTerm.app` (`make bundle`, arm64) | 1,023,062 |
| `clackterm` binary (`make build`, arm64) | 863,128 |
| iTerm2 3.7.9, all files, universal | 277,466,133 |

Signed and notarized release bundles add ~20 KB for the Developer ID signature and Apple notarization ticket.

## Start and memory

Measured headless at 960×620 with `/bin/sh` and an empty home folder:

- **Start to shell prompt:** median 261 ms (226 to 300 ms, 20 runs after warmup).
- **Physical footprint (1 tab → 8 tabs, idle shells):**
  - ClackTerm native process: **23.3 MB → 24.7 MB**
  - With macOS WebKit helper processes: **227.0 MB → 234.7 MB** (+7.7 MB across 7 additional tabs)

Reproduce with `cd engine/bench` and `web/tests/bench/` (commands in `engine/README.md` and `web/README.md`).
