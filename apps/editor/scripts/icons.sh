#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for variant in main preview; do
  dir=src-tauri/icons
  if [[ $variant == preview ]]; then
    dir+=/preview
    sed -e 's/ffdc51/c3a8ff/' -e 's/ffbc1d/a889f2/' -e 's/ee8b08/7555c6/' \
      -e 's/fff193/f0e6ff/' -e 's/ffde53/d9c5ff/' -e 's/ffca30/c0a5fc/' \
      -e 's/fff5a2/f7f2ff/' -e 's/ffe985/e6dbff/' -e 's/d67b08/694bb8/' \
      -e 's/ffb619/a07fe9/' -e 's/e89905/9576e2/' -e 's/f2a81a/a381e3/' \
      -e 's/ffa336/f38bb6/' icon.svg > "$work/icon.svg"
  else
    cp icon.svg "$work/icon.svg"
  fi
  pnpm tauri icon "$work/icon.svg" -o "$work/$variant"
  mkdir -p "$dir"
  cp "$work/$variant"/icon.{png,icns,ico} "$dir/"
done
