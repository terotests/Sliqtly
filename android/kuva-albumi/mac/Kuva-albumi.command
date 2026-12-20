#!/bin/sh
# Double-click in Finder: opens Kuva-albumi in the browser (Ctrl-C or closing the window stops it).
cd "$(dirname "$0")" && exec python3 kuva-albumi.py "$@"
