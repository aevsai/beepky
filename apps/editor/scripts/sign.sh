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
# Tauri imports APPLE_CERTIFICATE into its own ephemeral keychain and notarizes the app.
pnpm tauri bundle --ci --target aarch64-apple-darwin --bundles "$bundles" "$@"
bundle="$CARGO_TARGET_DIR/aarch64-apple-darwin/release/bundle"
app="$bundle/macos/$name.app"
plist="$app/Contents/Info.plist"
[[ $(plutil -extract CFBundleIdentifier raw "$plist") == "$identifier" ]]
[[ $(plutil -extract CFBundleShortVersionString raw "$plist") == "$version" ]]
cmp src-tauri/pi-editor.ts "$app/Contents/Resources/pi-editor.ts"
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
tar -czf "$base.app.tar.gz" -C "$bundle/macos" "$name.app"
pnpm tauri signer sign "$base.app.tar.gz" >/dev/null
test -s "$base.app.tar.gz.sig"
