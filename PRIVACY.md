# Privacy

ClackTerm is a [Pareto Cybernetics](https://paretocybernetics.com) project.

ClackTerm collects nothing. It has no telemetry, no analytics, no crash reporting
and no account, and it opens no listening port. What you type and what your
programs print stay on your Mac.

## The one network request

At most once a day, a couple of seconds after its window opens, the app asks
GitHub's public API for the latest release:
`https://api.github.com/repos/michael-berardi/clackterm/releases/latest`.
The request has no version, identifier or machine data. As with any web request,
GitHub sees your IP address. A newer release shows one line at the bottom of the
window; nothing is downloaded or installed.

Turn it off with **Check for Updates Automatically** in the app menu, or set
`CLACKTERM_NO_UPDATE_CHECK=1`. Headless runs never ask.

Programs you run in the terminal make their own connections, as in any terminal.
A link you click opens in your default browser.

## What is stored on disk

| Thing | Where |
| --- | --- |
| Theme and text size | The app's own WebKit data store in `~/Library/WebKit` |
| Last update check, its result and the version you skipped | `~/Library/Caches/clackterm/update.json` |
| That you turned the check off | `~/Library/Application Support/clackterm/updates-off` |

Scrollback is kept in memory only, up to 10,000 lines for each terminal, and is
gone when the terminal closes. Your shell keeps its own history, as it does in
any terminal.

## What the app touches

| Thing | When |
| --- | --- |
| Clipboard, writing | When you copy, or when a program in the terminal sets it with OSC 52. |
| Clipboard, reading | Only when you paste. A program that asks for the clipboard with OSC 52 gets no answer. |
| Folder and name of the running program | Read from macOS for the tab title and so that a new tab starts in the same folder. Never stored. |
| Desktop, Documents, Downloads, other volumes | Only when a program you run wants them. macOS asks you first, in ClackTerm's name. |
