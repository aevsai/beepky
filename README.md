<p align="center">
  <a href="https://beepky.app/"><img src="apps/beepky/public/beepky.png" width="88" height="88" alt="Beepky home"></a>
</p>

<h1 align="center">Beepky</h1>

<p align="center">
  <strong>A Markdown and CSV editor for the files you already have.</strong><br>
  Open a folder, write offline, and save directly to disk. No import or account required.
</p>

<p align="center">
  <a href="https://beepky.app/#demo"><strong>Try the demo</strong></a> ·
  <a href="https://beepky.app/#features">Screenshots</a> ·
  <a href="docs/editor.md">Editor guide</a> ·
  <a href="https://github.com/aevsai/beepky/issues">Issues</a> ·
  <a href="LICENSE">License</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/beepky/public/screens/book.webp">
  <img src="apps/beepky/public/screens/folders.webp" width="100%" alt="Beepky editing Sunset walk, a Markdown travel journal with a checklist, navigation on the left, and a heading outline on the right">
</picture>

## Try Beepky

**In your browser:** [Open a sample note](https://beepky.app/#demo), check off a task, then switch to Markdown source to see what changed. Download the `.md` file to keep your edits. Reloading resets the demo.

**On desktop:** Download for [macOS on Apple silicon](https://beepky.app/download/mac), [Windows x64](https://beepky.app/download/windows), or [Debian-based Linux amd64](https://beepky.app/download/linux). Windows and Linux builds are experimental and unsigned.

## Inside the desktop app

- **Browse your folders.** Search across projects, pin notes, or [read a folder like a book](apps/beepky/public/screens/book.webp) with chapters and an outline.
- **Write in rich text or [Markdown source](apps/beepky/public/screens/source.webp).** Follow wiki links, add images, and preview Mermaid diagrams without leaving the document. Open `.mdx` in Source mode to edit text and JSX without running code.
- **Edit tables.** Work with Markdown tables or open a [CSV grid](apps/beepky/public/screens/csv.webp). Formulas stay plain text.
- **Review changes with Git.** [Compare versions](apps/beepky/public/screens/changes.webp), restore an earlier draft, or review GitHub pull requests. Saving a file doesn’t commit or publish it.
- **Connect an assistant if you want to.** Connect an MCP client to one folder. On macOS and Linux, it can read the open draft, including unsaved edits. [Review proposed edits](apps/beepky/public/screens/review.webp) before saving.

## Use cases

- **[Documentation as code](https://beepky.app/use-cases/documentation-as-code/).** Open the repository root and switch to **Documentation view** to browse `docs/` by page title. Update a guide on the feature branch so reviewers can check the examples and code in the same pull request.
- **[Blogs as code](https://beepky.app/use-cases/blogs-as-code/).** Write a post in your site’s Markdown folder, such as `src/content/blog/`. Use **Metadata** to edit the title and date in YAML frontmatter. Commit and push the post through your existing publishing workflow.
- **[Plan a post with Claude](https://beepky.app/use-cases/claude/).** Use **Install MCP…** to connect Claude Desktop to your research folder. Ask Claude to outline a post and cite the saved notes behind each point. Claude can read saved Markdown and CSV files throughout that folder.
- **[Update docs with Codex](https://beepky.app/use-cases/codex/).** After changing a command in Codex, connect it to your project with **Install MCP…**. On macOS or Linux, open the guide in Beepky and ask Codex to update the guide’s examples. [Review the proposal](apps/beepky/public/screens/review.webp) before accepting and saving it.

## Run locally

Use Node.js 22.23.4 (`.nvmrc`) and pnpm 11.13.1. For the native app, install Rust via rustup and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS: Xcode Command Line Tools on macOS, MSVC Build Tools and WebView2 on Windows, or WebKitGTK 4.1 and GTK development packages on Linux. The toolchain is pinned in `rust-toolchain.toml`.

```sh
pnpm install --frozen-lockfile
pnpm dev              # desktop app
pnpm dev:beepky       # Astro website at http://localhost:4322
```

Run `pnpm dev:editor:preview` instead of `pnpm dev` for a separate app with its own preferences and folder grants. Both desktop commands use port 1438, so run one at a time.

### Build

Run `pnpm build:editor` on the target OS. Unsigned builds go in `target/release/bundle/`: `macos/*.app`, `nsis/*-setup.exe` or `deb/*.deb`. The [release script](apps/editor/RELEASE.md) builds all three on an Apple silicon Mac with Docker Desktop. Only macOS builds are signed and notarized.

On macOS, use **Add location…** for local folders or synced folders in Finder, including iCloud Drive and Google Drive. Quick Look requires macOS. Windows supports local drive folders and saved-file MCP access, but not live draft sharing, junctions or other reparse points.

```sh
pnpm build:editor --debug          # unsigned build in target/debug/bundle/
pnpm build:editor:preview --debug  # separate Beepky Preview build
pnpm build:beepky                  # static website in apps/beepky/dist
```

### iPhone and iPad

One universal app targets iOS and iPadOS 17 or later. On a Mac with full Xcode, install an iOS simulator runtime and the [Tauri iOS prerequisites](https://v2.tauri.app/start/prerequisites/#ios). The first run generates the Xcode project in `apps/editor/src-tauri/gen/apple/`.

```sh
pnpm dev:editor:ios                               # choose an iPhone or iPad simulator
pnpm build:editor:ios --debug --target aarch64-sim # Apple silicon simulator
pnpm build:editor:ios                             # unsigned device build
```

Under `apps/editor/src-tauri/gen/apple/build/`, the simulator build produces `arm64-sim/Beepky.app` and the device build produces `arm64/Beepky.ipa`. Installing on a device requires signing: set `APPLE_DEVELOPMENT_TEAM` and run `bash apps/editor/scripts/ios.sh build --export-method debugging`.

**iPhone Duo** uses the same target. Build with [Xcode 27.1 or later](https://developer.apple.com/iphone-duo/prepare/) for edge-to-edge support and the Duo simulator. The outline switches between a scrollable row and a sidebar as the window resizes. Fold-specific positioning is an enhancement when WebKit exposes viewport segments.

Choose **Open files…** in the Library or file menu to import up to 32 Markdown, MDX or CSV files at a time (512 KB each). The Library lists open copies, not the original Files folders. Tap the filename to change icons, or use the page count and arrows to switch documents. Drafts, pins and recent pages are session-only. Use **Save copy** for each edited document before quitting. Mobile doesn’t overwrite originals automatically or run desktop folder, Git, stdio MCP or updater services.

The Library opens as a drawer on narrow screens. At 600 points and wider it sits beside the editor. The Duo book layout starts at 30/70; drag the divider up to 60/40, or double-tap it to reset. Smaller windows reserve at least 360 points for the editor.

**Remote MCP:** Use **⋯ → Connect assistant…** to share one open mobile draft with an OAuth-capable MCP client. The [mobile relay guide](apps/relay/README.md) covers pairing, permissions, local testing and deployment. The relay is a separate Worker; building the app or website doesn’t publish it.

<details>
<summary>Website configuration, analytics, and deployment</summary>

The [Mac](https://beepky.app/download/mac), [Windows](https://beepky.app/download/windows), and [Linux](https://beepky.app/download/linux) links redirect to the newest stable release with an installer for that platform on GitHub. Cloudflare caches release metadata for five minutes. No build variable or site rebuild is needed when publishing a release. The demo’s download button only exports a local Markdown file.

Production builds use [PostHog US project 836942](https://us.posthog.com/project/836942). Only after opt-in does the site send page views and demo/download clicks, never editor content or session replay. Cookie settings lets visitors withdraw consent and clears the visitor and session IDs. Analytics is off by default in development. To disable it in a build, set `PUBLIC_POSTHOG_PROJECT_TOKEN` to an empty string. To use a different project, set its public `phc_…` token and `PUBLIC_POSTHOG_REGION` (`us` or `eu`) at build time.

Cloudflare Workers Static Assets serves `apps/beepky/dist` at `beepky.app`. For Workers Builds, connect `aevsai/beepky`, select `main`, and keep the repository root as the working directory. Use `pnpm build:beepky` for the build command (the default `pnpm build` builds the desktop app) and `npx wrangler@4.99.0 deploy` for the deploy command. No signing credentials or app secrets are needed. Keep production deployments restricted to `main`.

</details>

### Test

```sh
pnpm verify:editor                          # types, editor, releases, Git, filesystem, MCP
pnpm --filter @beepky/relay test           # local Worker, OAuth and MCP integration
pnpm --filter @beepky/site exec playwright install chromium
pnpm test                                   # editor plus the built website and browser test
node --test apps/editor/src-tauri/tests/pi-editor.mjs  # optional, requires Pi on PATH
```

Use a disposable folder for manual testing. Git operations are opt-in: trust the repository before enabling them, since hooks and filters can run programs. MCP reads saved files in a selected location. On macOS and Linux, it also reads the open draft in that location by default. Use **File actions → Pause MCP for this draft** to pause live access. Review rendered proposals or inspect the source diff before accepting them. Only Save writes the draft.

## Project structure

- [`apps/editor`](apps/editor) — React, Vite, and Tauri desktop and mobile editor. [Native commands](apps/editor/src-tauri) handle macOS integration, Git, and MCP.
- [`apps/beepky`](apps/beepky) — [beepky.app](https://beepky.app/), the Astro site and interactive demo.
- [`packages/ui`](packages/ui) — shared editing components, Markdown and CSV conversion, styles, and fonts.
- [`crates/beepky-folders`](crates/beepky-folders) — scoped file access, search, and conflict-checked writes.

## Licensing

Copyright © 2026 Beepky contributors. Sunset photograph by [Artem Evsikov](https://aevsai.me/).

Beepky is **source-available** under the [Apache License 2.0 with Commons Clause 1.0](LICENSE). You can use it at home or at work, customize it, and share it with the required notices. You can sell what you write. The license does not permit selling a product or service whose value comes entirely or substantially from Beepky’s functionality, such as a rebranded copy or paid hosted version.

Earlier license grants are unaffected. Third-party components retain [their own licenses](THIRD_PARTY.md).
