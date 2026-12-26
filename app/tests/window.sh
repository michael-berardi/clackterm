#!/bin/sh
# Drives a built ClackTerm without showing a window. Usage: window.sh path/to/clackterm
set -eu
cd "$(dirname "$0")"
program=$(cd "$OLDPWD" && cd "$(dirname "$1")" && pwd)/$(basename "$1")
out=$("$program" --headless --width 960 --height 620 --auto-exit-ms 60000 --eval "$(cat window.js)")
echo "$out"
[ "$out" = '"window: all passed"' ]
