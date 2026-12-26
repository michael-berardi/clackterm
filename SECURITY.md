# Security

ClackTerm is a [Pareto Cybernetics](https://paretocybernetics.com) project.

## Reporting a vulnerability

Report it privately through GitHub's "Report a vulnerability" button on the
Security tab of this repository. Do not open a public issue for a suspected
vulnerability. Include the macOS version and the smallest sequence of bytes or
steps that shows the problem.

Supported: the latest release.

## What is trusted

The shell and the programs you start run with your own rights, as in any
terminal. ClackTerm is not a sandbox. What those programs *print* is not trusted:
a log file, a remote host or a downloaded text can contain any bytes. Such output
must not run a command, read your clipboard or use more memory than its limits
allow.

## How output is kept in its place

**The clipboard is write-only.** A program can set the clipboard with OSC 52. A
request to read it gets no answer, because it may hold a password. Output can
therefore replace what you copied: look at what you paste.

**Answers have a fixed form.** The engine answers questions about its state, such
as the cursor position, colors and modes. It never sends a title, link or other
text from the output back to the shell, so output cannot type a command that way.

**Pastes cannot break out.** With bracketed paste on, text with control
characters other than Tab and line breaks is refused, so it cannot end the paste
early and run the rest. Pastes over 1 MB are refused too. Without bracketed paste
a line break runs the line, as in any terminal. Dropped files become quoted paths.

**Links need a click.** Only `http`, `https` and `mailto` addresses are opened,
by your default browser or mail program. Text and target of an OSC 8 link can
differ, as on a web page.

**Input has limits.** An operating system command holds at most 8 MB, a title
4 KB, a link 8 KB and a scrollback 10,000 lines. The app holds at most 256
terminals.

## The window

The page that draws the terminal comes from the program itself. It has no network
access, its Content-Security-Policy allows only its own files, and it reaches
native code only through the commands listed in `app/bezel.toml`. No port is
opened. Terminal text is painted on a canvas and never becomes HTML. The model of
the window layer is in
[Bezel's SECURITY.md](https://github.com/michael-berardi/bezel/blob/main/SECURITY.md).

The update notice is made in native code. Only a version number is used from
GitHub's reply, and nothing is downloaded or installed.

## Known limits

- A program can set the clipboard without a question. There is no switch for it.
- A program can set the tab title to any text, also a misleading one.
- Builds made with `make` are signed ad hoc, for the Mac that made them.
