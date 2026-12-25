#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Tauri generates one Xcode target for both iPhone and iPad.
apple=src-tauri/gen/apple
if [[ ! -d $apple/markdown-editor.xcodeproj ]]; then
  pnpm tauri ios init --ci
fi
# Include the manifest at the app root. Don't copy previously built Rust archives as resources.
if ! grep -q 'PrivacyInfo.xcprivacy in Resources' "$apple/markdown-editor.xcodeproj/project.pbxproj"; then
  sed 's|- path: Externals$|- path: ../../ios/PrivacyInfo.xcprivacy|' "$apple/project.yml" > "$apple/beepky.yml"
  xcodegen generate --spec "$apple/beepky.yml"
  grep -q 'PrivacyInfo.xcprivacy in Resources' "$apple/markdown-editor.xcodeproj/project.pbxproj" || {
    echo 'Failed to include PrivacyInfo.xcprivacy in the iOS app.' >&2
    exit 1
  }
fi
# iOS masks the corners itself. Crop the desktop margin and fill behind the key.
sed -e 's/viewBox="-6 -6 140 140"/viewBox="5 5 118 118"/' \
    -e 's|</defs>|</defs><rect width="128" height="128" fill="url(#base)"/>|' \
    icon.svg > src-tauri/gen/icon-ios.svg
pnpm tauri icon src-tauri/gen/icon-ios.svg -o src-tauri/gen/app-icons
icons="$apple/Assets.xcassets/AppIcon.appiconset"
cp src-tauri/gen/app-icons/ios/*.png "$icons/"
# App Store Connect rejects an alpha channel even when every pixel is opaque.
xcrun pngcrush -q -force -c 2 src-tauri/gen/app-icons/ios/AppIcon-512@2x.png "$icons/AppIcon-512@2x.png"
# Tauri moves the simulator .app out of the archive without replacing it.
if [[ $1 == build && "$*" == *aarch64-sim* ]]; then
  rm -rf "$apple/build/arm64-sim/Beepky.app"
fi
# Only the public OAuth App ID belongs in the iOS bundle, never a client secret.
plist=src-tauri/gen/github.plist
plutil -create xml1 "$plist"
plutil -insert GitHubOAuthClientID -string "${BEEPKY_GITHUB_CLIENT_ID-Ov23livjBSUUtVt0YAw1}" "$plist"
exec pnpm tauri ios "$1" --config '{"bundle":{"iOS":{"infoPlist":"gen/github.plist"}}}' "${@:2}"
