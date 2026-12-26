<!-- update-contract: v1 -->
# Updates

ClackTerm tells you when a newer release exists. It never downloads or installs
one: you decide when to update.

## The daily check

A couple of seconds after the window opens, the app asks GitHub for its latest
release, at most once in 24 hours:

```text
https://api.github.com/repos/michael-berardi/clackterm/releases/latest
```

It is one anonymous request with the fixed User-Agent `bezel-update-check`, which
is that of [Bezel](https://github.com/michael-berardi/bezel/blob/main/docs/updates.md),
the framework that makes it. It sends no version, identifier, cookie or machine
data. The window never waits for it, and it gives up after 4 seconds. A failure is
recorded with its cause and shown nowhere else. Only stable `x.y.z` releases newer
than yours count.

## The notice

A newer release shows one line at the bottom of the window:

- **Open release page** opens the release in your browser.
- **Later** hides the line for a day.
- **Skip** hides it until a still newer release.

## Turn it off

- Uncheck **Check for Updates Automatically** in the app menu, or
- set `CLACKTERM_NO_UPDATE_CHECK=1`. `BEZEL_NO_UPDATE_CHECK=1` does the same for
  every app built with Bezel.

There is also no check and no notice in a headless or mirror run, or when `CI`,
`CLAUDECODE`, `CODEX_SANDBOX`, `GEMINI_CLI` or `AI_AGENT` is set.

## Install an update

**The download.** Get `ClackTerm-<version>-macos-arm64.zip` and `SHA256SUMS` from the
[latest release](https://github.com/michael-berardi/clackterm/releases/latest) into
one folder and check the archive there:

```sh
shasum -a 256 --ignore-missing -c SHA256SUMS
```

Quit ClackTerm, unzip the archive and replace the old app. The app is signed with an
Apple Developer ID and notarized by Apple, so macOS checks it too.

**A build from source.** Run `git pull` and `make install` in your checkout.

To go back, install an older release the same way. Theme and text size are kept.

## Files

| File | Contents |
| --- | --- |
| `~/Library/Caches/clackterm/update.json` | Last check and its result, and the version you skipped |
| `~/Library/Application Support/clackterm/updates-off` | There only while the menu item is off |

Only you can read them. `XDG_CACHE_HOME` and `XDG_CONFIG_HOME` move them.
