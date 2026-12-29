#!/bin/zsh
# Double-click this file on a Mac to open Hemi's site. Close the window it opens to stop Hemi.
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
if ! command -v uv >/dev/null; then
  echo "Hemi needs a free tool called uv first. Install it from https://docs.astral.sh/uv/"
  echo "then double-click this file again."
  read -r "?Press Return to close."
  exit 1
fi
uv run hemi web
