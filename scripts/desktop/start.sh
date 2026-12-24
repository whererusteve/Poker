#!/bin/bash
# Double-click this to play. It starts the game and opens it in your browser.
cd "$(dirname "$0")/files" || exit 1

# A Mac marks everything that was downloaded, and would ask about the program
# inside this folder all over again. You've just said yes to opening this, so
# clear the mark from that one file.
if command -v xattr >/dev/null; then xattr -d com.apple.quarantine ./node 2>/dev/null; fi

export DESKTOP=1 STATIC_DIR=./game CONTENT_DIR=./content
./node server.mjs
status=$?
if [ "$status" -ne 0 ] && [ "$status" -lt 128 ]; then
  echo "Something went wrong. The message above should say what."
  read -r -p "Press Enter to close. "
fi
