#!/usr/bin/env bash
# Run only the bundler and signer under Infisical, never Vite or Cargo.
set -euo pipefail
cd "$(dirname "$0")/.."
for key in APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_SIGNING_IDENTITY APPLE_TEAM_ID \
           APPLE_API_KEY_ID APPLE_API_ISSUER_ID APPLE_API_KEY_P8; do
  [[ -n ${!key:-} ]] || { echo "Missing $key" >&2; exit 1; }
done
[[ $APPLE_API_KEY_ID =~ ^[[:alnum:]]+$ && $APPLE_SIGNING_IDENTITY == 'Developer ID Application:'* ]] || exit 1
name=$1 version=$2 identifier=$3 assets=$4
shift 4
unset GH_TOKEN GITHUB_TOKEN APPLE_ID APPLE_PASSWORD APPLE_PROVISIONING_PROFILE
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export APPLE_API_ISSUER=$APPLE_API_ISSUER_ID APPLE_API_KEY=$APPLE_API_KEY_ID
export APPLE_API_KEY_PATH="$work/AuthKey_$APPLE_API_KEY.p8"
printf %s "$APPLE_API_KEY_P8" | base64 --decode > "$APPLE_API_KEY_PATH"
unset APPLE_API_KEY_P8
bundles=app
if [[ -n $assets ]]; then
  : "${TAURI_SIGNING_PRIVATE_KEY:?Missing signing key}" "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:?Missing signing password}"
  bundles=app,dmg
fi
# Tauri copies macOS.files without signing nested extensions. Sign inside out.
preview=../../target/quick-look/Markdown.appex
[[ $(plutil -extract CFBundleIdentifier raw "$preview/Contents/Info.plist") == "$identifier.quicklook" ]]
[[ $(plutil -extract CFBundleShortVersionString raw "$preview/Contents/Info.plist") == "$version" ]]
(
  keychain="$work/preview.keychain-db"
  password=$(openssl rand -hex 24)
  security create-keychain -p "$password" "$keychain"
  trap 'security delete-keychain "$keychain"' EXIT
  security unlock-keychain -p "$password" "$keychain"
  printf %s "$APPLE_CERTIFICATE" | base64 --decode > "$work/cert.p12"
  security import "$work/cert.p12" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
  codesign --force --timestamp --options runtime --keychain "$keychain" --sign "$APPLE_SIGNING_IDENTITY" \
    --entitlements quick-look/Preview.entitlements "$preview"
)
# Tauri imports APPLE_CERTIFICATE into its own ephemeral keychain and notarizes the app.
pnpm tauri bundle --ci --target aarch64-apple-darwin --bundles "$bundles" "$@"
bundle="$CARGO_TARGET_DIR/aarch64-apple-darwin/release/bundle"
app="$bundle/macos/$name.app"
plist="$app/Contents/Info.plist"
[[ $(plutil -extract CFBundleIdentifier raw "$plist") == "$identifier" ]]
[[ $(plutil -extract CFBundleShortVersionString raw "$plist") == "$version" ]]
cmp src-tauri/pi-editor.ts "$app/Contents/Resources/pi-editor.ts"
codesign --verify --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\"" "$app/Contents/PlugIns/Markdown.appex"
codesign --verify --strict --deep -R="anchor apple generic and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\"" "$app"
xcrun stapler validate "$app"
[[ -n $assets ]] || exit 0

dmg="$bundle/dmg/${name}_${version}_aarch64.dmg"
codesign --verify --strict "$dmg"
if ! xcrun stapler validate "$dmg" >/dev/null 2>&1; then
  xcrun notarytool submit "$dmg" --key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" --wait
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
fi
base="$assets/${name// /-}_${version}_aarch64"
cp "$dmg" "$base.dmg"
# Tauri strips the bundle name; macOS AppleDouble entries like ._Beepky.app break extraction.
COPYFILE_DISABLE=1 tar -czf "$base.app.tar.gz" -C "$bundle/macos" "$name.app"
updates=("$base.app.tar.gz")
if [[ $name == Beepky ]]; then
  updates+=("$assets/Beepky_${version}_x64-setup.exe" "$assets/Beepky_${version}_amd64.deb")
fi
for file in "${updates[@]}"; do
  pnpm tauri signer sign "$file" >/dev/null
  test -s "$file.sig"
done
