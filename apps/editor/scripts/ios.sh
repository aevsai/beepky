#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Tauri generates one Xcode target for both iPhone and iPad.
apple=src-tauri/gen/apple
if [[ ! -d $apple/markdown-editor.xcodeproj ]]; then
  pnpm tauri ios init --ci
fi
# iOS masks the corners itself. Crop the desktop margin and fill behind the key.
sed -e 's/viewBox="-6 -6 140 140"/viewBox="5 5 118 118"/' \
    -e 's|</defs>|</defs><rect width="128" height="128" fill="url(#base)"/>|' \
    icon.svg > src-tauri/gen/icon-ios.svg
pnpm tauri icon src-tauri/gen/icon-ios.svg -o src-tauri/gen/app-icons
cp src-tauri/gen/app-icons/ios/*.png "$apple/Assets.xcassets/AppIcon.appiconset/"
# Tauri moves the simulator .app out of the archive without replacing it.
if [[ $1 == build && "$*" == *aarch64-sim* ]]; then
  rm -rf "$apple/build/arm64-sim/Beepky.app"
fi
exec pnpm tauri ios "$@"
