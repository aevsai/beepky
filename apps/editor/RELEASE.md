# Beepky macOS releases

Run these commands at the repository root. Beepky (yellow keycap) keeps the original `com.lutinapp.markdown-editor` data and folder grants. Beepky Preview (lavender keycap) uses `com.lutinapp.markdown-editor.preview`. If you installed MCP from a previous prototype, update the executable path in that client to `/Applications/Beepky.app/Contents/MacOS/markdown-editor` for the installed main app; the installer deliberately refuses conflicting entries.

```sh
pnpm verify:editor
pnpm release:local editor main patch --dry-run
pnpm release:local editor preview patch --dry-run
```

Dry runs are offline and do not write files. For an unsigned local build run `pnpm build:editor` or `pnpm build:editor:preview` (append `--debug` for quicker builds). Use `pnpm dev:editor` or `pnpm dev:editor:preview` one at a time. Regenerate icons with `bash apps/editor/scripts/icons.sh`.

## Signed builds

Use a clean checkout on macOS with Xcode, aarch64-apple-darwin, frozen pnpm dependencies, and Infisical access to Beepky’s production `cicd` secrets. Initialize the Beepky project locally with `infisical init`; do not commit `.infisical.json` or credentials. The signing step needs `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_TEAM_ID`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`, `APPLE_API_KEY_P8` and, for drafts, `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Use `pnpm install:editor:local` or `pnpm install:editor:local:preview` to sign, notarize and install in `/Applications` without changing versions or Git.

## Distribution

Set `BEEPKY_REPOSITORY` to the intended GitHub `owner/repository` in your shell. Releases require authenticated Git and GitHub CLI access, a matching fetch and push `origin`, clean `main` equal to `origin/main`, and GitHub Actions disabled. Stop dev servers before releasing. Replace `patch` with `minor`, `major` or a higher explicit X.Y.Z. Creating a draft **commits and pushes** the version and annotated tag. Review and edit the notes in GitHub before publishing.

```sh
pnpm release:local editor preview patch     # separate Preview app, editor-vX.Y.Z-preview
pnpm release:local editor preview publish   # publish as prerelease only

pnpm release:local editor main patch        # main app, editor-vX.Y.Z
pnpm release:local editor main stage        # publish main build as prerelease
pnpm release:local editor main promote      # same assets, mark stable
# Or use main publish instead of stage + promote to go straight from draft to stable.
```

Finish one version per stream before bumping it again. Publication uses the checked-in version, never GitHub’s latest draft. GitHub Releases is the distribution surface. The DMG, archive and archive signature must match the SHA-256 digests in the remote tag. The scripts do not set GitHub’s Latest flag or update the website. Set `PUBLIC_BEEPKY_DMG_URL` only after a stable Main DMG is public.

If upload fails after the atomic push, leave `target/beepky/editor-v…/` intact and use `pnpm release:local editor main retry` (or `preview retry`) to fill missing assets. An unexpected asset or checksum stops publication. If the push failed, inspect the local commit, annotated tag and remote before retrying the atomic push; do not force-push. After a hard interruption, remove `target/beepky/building` only after confirming no signing/build process is active.
