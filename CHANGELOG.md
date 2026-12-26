# Changelog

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
