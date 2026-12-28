# Beepky desktop releases

Run these commands at the repository root. Beepky (yellow keycap) uses `app.beepky.editor`. Beepky Preview (lavender keycap) uses `app.beepky.editor.preview`. Each has its own settings and folder grants. Existing desktop workspaces migrate to absolute folder paths. Confirm missing folder permissions when prompted. New MCP configurations use `beepky` with `--mcp` for all connected folders. Legacy path and location ID arguments stay scoped to one folder. Your original files and prototype data stay in place. The installed main executable is `/Applications/Beepky.app/Contents/MacOS/markdown-editor`.

Complete the [editor parity checklist](../../docs/editor-parity.md#release-parity-checklist) for shared changes. Install Playwright Chromium once before the layout check.

```sh
pnpm verify:editor
pnpm test:editor:layouts
pnpm release:local editor main patch --dry-run
pnpm release:local editor preview patch --dry-run
```

Dry runs are offline and do not write files. For an unsigned local build run `pnpm build:editor` or `pnpm build:editor:preview` (append `--debug` for quicker builds). Use `pnpm dev:editor` or `pnpm dev:editor:preview` one at a time. Regenerate icons with `bash apps/editor/scripts/icons.sh`.

## Signed builds

Use a clean checkout on macOS with Xcode, aarch64-apple-darwin, frozen pnpm dependencies, and Infisical access to Beepky’s production `cicd` secrets. Initialize the Beepky project locally with `infisical init`; do not commit `.infisical.json` or credentials. The signing step needs `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_TEAM_ID`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`, `APPLE_API_KEY_P8` and, for drafts, `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Use `pnpm install:editor:local` or `pnpm install:editor:local:preview` to sign, notarize and install in `/Applications` without changing versions or Git.

## Distribution

Main releases also require Docker Desktop running locally on Apple silicon. The release script builds unsigned Windows x64 (NSIS) and Linux amd64 (Debian) installers before signing the Mac build. The container gets the Rust sources, frontend bundles and verified Tauri CLI, not the signing credentials. The first build downloads the cross-compilers and WebKitGTK libraries; subsequent builds reuse Docker’s cache. Preview releases and local installs remain macOS-only.

Set `BEEPKY_REPOSITORY` to the intended GitHub `owner/repository` in your shell. Releases require authenticated Git and GitHub CLI access, a matching fetch and push `origin`, clean `main` equal to `origin/main`, and GitHub Actions disabled. Stop dev servers before releasing. Replace `patch` with `minor`, `major` or a higher explicit X.Y.Z. Creating a draft **commits and pushes** the version and annotated tag. Review and edit the notes in GitHub before publishing.

```sh
pnpm release:local editor preview patch     # separate Preview app, editor-vX.Y.Z-preview
pnpm release:local editor preview publish   # publish as prerelease only

pnpm release:local editor main patch        # main app, editor-vX.Y.Z
pnpm release:local editor main stage        # publish main build as prerelease
pnpm release:local editor main promote      # same assets, mark stable
# Or use main publish instead of stage + promote to go straight from draft to stable.
```

Finish one version per stream before bumping it again. Publication uses the checked-in version, never GitHub’s latest draft. GitHub Releases is the distribution surface. Every asset, including the Windows and Linux installers for Main, must match the SHA-256 digests in the remote tag. The scripts do not set GitHub’s Latest flag. The website’s `/download/mac`, `/download/windows`, and `/download/linux` routes pick up stable Main installers within five minutes of publication or promotion, skipping drafts and prereleases.

The website Worker serves `/api/releases/update/{target}/{arch}/{current_version}`. Deploy it before shipping the first updater-enabled build. Main accepts stable releases by default; `X-Beepky-Update-Stream: production-preview` also includes staged Main releases. `-preview` versions use only the separate Preview app. The updater requires a matching `.sig` for the Mac `.app.tar.gz`, Windows `.exe` or Linux `.deb`. These Tauri signatures are separate from OS code signing. Keep the public key in `src-tauri/tauri.conf.json` paired with the release signing key. Existing builds without an updater need a one-time manual installation.

If upload fails after the atomic push, leave `target/beepky/editor-v…/` intact and use `pnpm release:local editor main retry` (or `preview retry`) to fill missing assets. An unexpected asset or checksum stops publication. If the push failed, inspect the local commit, annotated tag and remote before retrying the atomic push; do not force-push. After a hard interruption, remove `target/beepky/building` only after confirming no signing/build process is active.
