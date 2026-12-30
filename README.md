<p align="center">
  <a href="https://beepky.app/"><img src="apps/beepky/public/beepky.png" width="88" height="88" alt="Beepky home"></a>
</p>

<h1 align="center">Beepky</h1>

<p align="center">
  <strong>A Markdown and CSV editor for the files you already have.</strong><br>
  Open a folder, write offline, and save directly to disk. No import or account required.
</p>





<p align="center">
  <a href="https://beepky.app/"><strong>Open web editor</strong></a> ·
  <a href="https://beepky.app/about/#features">Features</a> ·
  <a href="docs/editor.md">Editor guide</a> ·
  <a href="https://github.com/aevsai/beepky/issues">Issues</a> ·
  <a href="LICENSE">License</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/editor-dark.webp">
  <img src="docs/screenshots/editor-light.webp" width="100%" alt="Beepky editing Sunset walk, a Markdown journal with a sunset photo and checklist, local folders on the left, and a page outline on the right">
</picture>

## Edit in your browser

Open [beepky.app](https://beepky.app/) in the built-in **Beepky** location with `README.md` and the **Features** and **Use cases** folders. Click the location name to reopen its README. Choose **File actions (⋯) → Open file** for a single document or **+** beside **Locations** to add a folder. Desktop Chrome and Edge can save directly to disk. Other browsers can open copies and download edits. Locations stay connected for this tab only; reconnect after refreshing. Save before closing. Beepky does not upload the folder or store a backup.

**Page icons:** In the browser or desktop editor, choose **File actions (⋯) → Page icon** or click an existing icon beside the heading. Pick an emoji, a color and symbol, or a PNG, JPEG or WebP. Save the Markdown file to keep the icon with it. Beepky uses a YAML field such as `beepky-icon: "book:purple"`; uploaded images become small embedded PNGs. The icon is part of the file, including shared copies.

**Link accents:** Choose **Settings → Writing space → Accent color** in the browser or desktop editor. **Auto** matches the page icon’s background, or uses gold for pages without a colored icon. Pick a fixed color or **None** for standard links. Like spacing and typeface, this preference can be overridden for a location or file and doesn’t change the Markdown.

Built-in guides have permanent [editor URLs](https://beepky.app/editor/use-cases/what-is-git/). Click an outline heading to link to that section. Back and Forward also work for local files, but their addresses use random IDs that only work in the current tab until reload or disconnection. Copying an editor URL never includes unsaved edits.

**Share** sends a copy of the current draft, including unsaved edits and metadata, not the folder or linked images. Small files can also become snapshot links. The filename and text are encoded in the URL fragment, not encrypted. Anyone with the link can read it, and it may appear in browser history. Links cannot be revoked and do not sync later edits. For sensitive documents, use a trusted file transfer instead.

## Download Beepky

Download for [macOS on Apple silicon](https://beepky.app/download/mac), [Windows x64](https://beepky.app/download/windows), or [Debian-based Linux amd64](https://beepky.app/download/linux). Windows and Linux builds are experimental and unsigned.

## Inside the desktop app

- **Browse your folders.** Search across projects, pin notes, or [read a folder like a book](docs/screenshots/book.webp) with chapters and an outline.
- **Write in rich text or [Markdown source](docs/screenshots/source.webp).** Follow wiki links, add images, and preview Mermaid diagrams without leaving the document. Open `.mdx` in Source mode to edit text and JSX without running code.
- **Edit [JSON Canvas](docs/editor.md#json-canvas) files.** Open an Obsidian `.canvas` board or create one with text, links, files, groups and connections.
- **Edit tables.** Work with Markdown tables or open a [CSV grid](docs/screenshots/csv.webp). Formulas stay plain text.
- **Review changes with Git.** [Compare versions](docs/screenshots/changes.webp), restore an earlier draft, or review GitHub pull requests. Saving a file doesn’t commit or publish it.
- **Connect an assistant if you want to.** One `beepky` MCP connection covers all folders you add to Beepky. On macOS and Linux, it can read the open draft, including unsaved edits. [Review proposed edits](docs/screenshots/review.webp) before saving.

## Use cases

- **[Documentation as code](https://beepky.app/use-cases/documentation-as-code/).** Open the repository root and switch to **Documentation view** to browse `docs/` by page title. Update a guide on the feature branch so reviewers can check the examples and code in the same pull request.
- **[Blogs as code](https://beepky.app/use-cases/blogs-as-code/).** Write a post in your site’s Markdown folder, such as `src/content/blog/`. Use **Metadata** to edit the title and date in YAML frontmatter. Commit and push the post through your existing publishing workflow.
- **[Work with an agent in Beepky](apps/beepky/src/pages/use-cases/working-with-an-agent.md).** Connect your chat app with MCP, review several rounds of edits as one diff and decide what to save or publish.
- **[Plan a post with Claude](https://beepky.app/use-cases/claude/).** Use **Install MCP…** to connect Claude Desktop to Beepky. Ask Claude to outline a post and cite the saved notes behind each point. Claude can read saved Markdown and CSV files in every connected folder.
- **[Update docs with Codex](https://beepky.app/use-cases/codex/).** After changing a command in Codex, connect it to Beepky with **Install MCP…**. On macOS or Linux, open the guide in Beepky and ask Codex to update the guide’s examples. [Review the proposal](docs/screenshots/review.webp) before accepting and saving it.

## Run locally

Use Node.js 22.23.4 (`.nvmrc`) and pnpm 11.13.1. For the native app, install Rust via rustup and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS: Xcode Command Line Tools on macOS, MSVC Build Tools and WebView2 on Windows, or WebKitGTK 4.1 and GTK development packages on Linux. The toolchain is pinned in `rust-toolchain.toml`.

```sh
pnpm install --frozen-lockfile
pnpm dev              # desktop app
pnpm dev:beepky       # Astro website at http://localhost:4322
```

Run `pnpm dev:editor:preview` instead of `pnpm dev` for a separate app with its own preferences and folder grants. Dev uses port 1438 and Preview uses 1439 so their WebViews keep separate workspaces. Desktop locations use absolute folder paths. When upgrading a prototype workspace, confirm any folders Beepky hasn’t previously been allowed to open.

### Build

Run `pnpm build:editor` on the target OS. Unsigned builds go in `target/release/bundle/`: `macos/*.app`, `nsis/*-setup.exe` or `deb/*.deb`. The [release script](apps/editor/RELEASE.md) builds all three on an Apple silicon Mac with Docker Desktop. Only macOS builds are signed and notarized.

For sync without Git, click **+** beside **Locations** on Mac (⇧⌘O). Choose iCloud Drive or a mounted Google Drive, OneDrive or Dropbox account. Its `Beepky` folder becomes the default for new files; switching drives doesn’t move existing files. On iPhone or iPad, connect that folder in Files. Providers sync saved files, not private stickies, drafts or preferences.

**New document** (⌘N) opens a blank draft. The first line sets the filename when you save. Use **+** on a folder to start there, or **Save as…** to choose a different name or folder. Drag a sidebar file to another location to copy its saved version. Use **Add location… → Open in Finder…** for other local or synced folders on Mac. Quick Look requires macOS. Windows supports local drive folders and saved-file MCP access, but not live draft sharing, junctions or other reparse points.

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

**Sign in with GitHub** uses Beepky’s OAuth App by default. To use your own, [register a GitHub OAuth App](https://github.com/settings/applications/new), enable **Device Flow**, and export `BEEPKY_GITHUB_CLIENT_ID` before building. Use the public client ID only, never the client secret. Set `BEEPKY_GITHUB_CLIENT_ID=''` to use fine-grained tokens instead. To run the offline OAuth check on macOS, see `apps/editor/src-tauri/ios/Tests/GitHubOAuthCheck.swift`.

Under `apps/editor/src-tauri/gen/apple/build/`, the simulator build produces `arm64-sim/Beepky.app` and the device build produces `arm64/Beepky.ipa`. Installing on a device requires signing: set `APPLE_DEVELOPMENT_TEAM` and run `bash apps/editor/scripts/ios.sh build --export-method debugging`.

**iPhone Duo** uses the same target. Build with [Xcode 27.1 or later](https://developer.apple.com/iphone-duo/prepare/) for edge-to-edge support and the Duo simulator. The outline switches between a scrollable row and a sidebar as the window resizes. Fold-specific positioning is an enhancement when WebKit exposes viewport segments.

Launch into a blank note. Before typing, resume a recent note, search, start a checklist or capture a sticky. Notes stay on this device. Tap the top left button (**⌘L**) for **Home** with Recents, Locations and Pinned. In landscape on an unfolded Duo, tap the sidebar button to show Home beside the editor. On wide iPads it starts open. The app remembers each layout separately. Tap the yellow pencil for a new note. For CSV and daily files, use **⋯** beside the pencil on full-screen Home or **⋯ → File** in the wide editor (**More actions…** on a blank note). Tap a folder name to expand it or **+** beside a Files folder to start a note there. The first nonblank line suggests the filename. Confirm the name and destination on first Save; CSV asks for a name upfront.

Tap **Connect iCloud Drive…** under **Locations** (or **Add location → Beepky in iCloud…**) and approve `iCloud Drive/Beepky` in Files to make it the default for new notes. Confirm the filename on first Save. Selecting a specific folder overrides the default.

Under **Home → Add location**, choose **Files folder…** to remember a folder from On My iPhone/iPad, iCloud Drive or another provider that supports folder selection in Files. Browse subfolders and open Markdown, MDX or CSV files (512 KB each). Edits to Files documents save to the original after a pause. Assistant edits stay in the draft until you explicitly save them. If the file changed elsewhere, choose **Reload from Files…** to compare versions. **Open latest** keeps a differing unsaved draft open as a copy. Removing a location forgets access without deleting files.

**⋯ → File → Save to folder…** writes a linked copy in a connected Files location. Enter a filename or a path under an existing folder, such as `Plans/Trip.md`. Beepky won’t replace an existing file or change the original page’s destination. Beepky checks open Files documents on return and every 15 seconds in the foreground. Clean pages reload automatically. For a conflict, **Compare… → Merge edits…** lets you prepare a new draft against the latest version.

**⋯ → View → Search locations…** shows recent files and searches filenames and paths across connected locations. Switch to **Text** for saved content; use **Find in document** for unsaved edits. Files search checks up to 64 folders and 64 text documents. GitHub search reads the connected branch tree (up to 10,000 document paths); text search downloads batches of 16 documents at that revision for local matching. Choose **Search next files** to continue. Refresh locations to get a new snapshot. Bare `[[wiki links]]` prefer a sibling in the same location, then nearby matches. Choose between ambiguous matches. Relative images up to 10 MiB resolve within the connected folder or branch, never from a standalone file.

**Home → Open file** opens up to 32 documents directly in Files without connecting a folder. Autosave updates the selected original. If you want a separate copy or the provider won’t allow writing, use **⋯ → File → Save as…** and choose a different name or destination. The open page stays linked to its original. Connected locations, icons, pins, recent paths and writing preferences persist locally. After a restart, pending Files edits recover as separate copies. Unpublished GitHub drafts reattach only after an authorized read of the same branch, path and version. Otherwise they recover as separate copies. Recovery is not a permanent backup; if storage fills, save before leaving the app.

Opening a document from Files grants access only to that document, not its folder. If another app sends a copy to Beepky’s Inbox, it has no link to the original. Use **⋯ → Share a copy…** to send the current draft as a file through the iOS share sheet. Sharing doesn’t mark the page saved, publish to GitHub or connect an assistant.

With a hardware keyboard, **⌘N** creates a page, **⌘O** opens files, **⇧⌘O** adds a Files location and **⌘W** or **×** closes the editor without discarding the page. Return to it from Recents or Pinned. Use **⋯ → File → Forget page…** to discard a draft or release a single-file grant. **⌘S** saves a linked Files document in place. For an unlinked draft, it offers to create a file in Beepky in iCloud if connected. Otherwise, or on GitHub pages, it opens **Save as…**. **⇧⌘S** always opens **Save as…**. Use **⌘F** for Find, **⌘P** for paths, **⇧⌘F** for saved text, **⌘E** for Home, **⇧Esc** for zen mode, **⌘1–9** for visible navigation rows, **⇧⌘L** for the outline and **⌘,** for Settings.

Tap a location’s icon to see **Continue working**, **Changes** and its files. Changes shows recent Beepky saves or GitHub commits with expandable patches. **Publish changes…** opens a review for edited files on a signed-in branch. Tap the three horizontal lines beside **Locations** and choose **Reorder locations** or focus a location and press **Option+↑/↓**. The order is local to this device.

Tap the location title above its files to pick a colored icon, emoji or PNG, JPEG or WebP logo. Tap the three horizontal lines and choose **Style for…** to set the location’s writing style. **⋯ → Settings** changes theme, text size, page width, writing style and focus. Use **Page icon…** for document icons, tap a photo’s frame control, or tap a table cell for wide and focused views. Choose **⋯ → File → All stickies** on an open page to search and edit private stickies, or **⋯ → Edit → Add sticky** to attach one to a page. Pull the page sideways while reading to reveal its margins; release to recenter. **Daily file…** opens or creates `YYYY-MM-DD.md` in Files, optionally at launch. See the [desktop and mobile feature audit](docs/editor-parity.md) for shared controls and remaining differences.

Browse folders without leaving the draft. Four direct Markdown or MDX pages make a book; CSV files don’t count. Go to Home and open **Book pages** to browse or sort chapters. Expansion choices, the last book page and reading offsets for recent Markdown pages persist locally.

**Documentation view** shows frontmatter or heading titles, falling back to cleaned filenames. Mobile requests just the first 4 KiB for visible labels. **Hide folders without Markdown, MDX or CSV files** also compacts single-child folders. This filter starts off on mobile: extra scans can cost provider requests. Each filtered listing probes up to 64 Files folders or 8 GitHub folders. Unchecked branches stay visible with a partial-results notice. Use **Refresh locations** to update listings and titles.

Choose **GitHub repository…** under **Home → Add location** to connect a GitHub.com branch. Enter `owner/repo` for public read-only access, or choose **Sign in with GitHub → Copy code and open GitHub**. Enter the code at `github.com/login/device`, approve Beepky, then return to select a repository and branch. OAuth requests `public_repo` by default. **Include private repositories** requests `repo`, which grants broad access across repositories, not just the selected branch.

**New branch** creates a remote branch from the displayed commit only after confirmation; it never includes unsaved drafts. The native picker stores credentials in this device’s Keychain when you connect a branch. Disconnecting removes that branch’s local credentials; revoke the OAuth grant separately in **GitHub → Settings → Applications → Authorized OAuth Apps**. Existing fine-grained tokens still work. Files and GitHub access do not use the assistant relay.

For a GitHub file, **⋯ → Version history…** lists up to 80 commits at that path on the connected branch. Choose a version to compare, preview or view its source. **Restore as draft** keeps a differing unsaved draft open as a separate copy. It doesn’t write to GitHub or change the original version used to detect conflicts.

**Version history → Pull requests → Load pull requests** shows open PRs, changed files, patches, reviews and comments. For private repositories, grant Pull requests read access. With Pull requests write access you can create a PR from the connected branch, comment, suggest a line replacement, review, approve or request changes. Each post needs confirmation. Reviews and suggestions recheck the PR revisions before posting. Missing patches disable approval. For connected GitHub branches with multiple recent authors, the Library and version history show author photos automatically, falling back to initials. Solo branches skip author badges.

**Version history → Activity** shows branch commits and changed files. **Authors** shows published line authors when signed in. For a complete review targeting your connected branch, **Merge pull request…** asks for confirmation and rechecks the reviewed revisions.

**Pull latest file…** compares the draft with one remote file. The bottom-right arrow opens review with the edited file selected. The count beside a repository on Home opens review with no files selected. Check the diffs and commit message, then **Commit and push** to publish up to 32 selected files directly to that branch. GitHub checks the original file versions; permissions, protected branches and conflicts can block the commit. **Save as…** never publishes. This is not a local clone or offline commit. Mobile doesn’t run desktop Git, stdio MCP or updater services.

**Remote MCP:** Use **⋯ → Edit → Connect assistant…** to share one open mobile draft with an OAuth-capable MCP client. The [mobile relay guide](apps/relay/README.md) covers pairing, permissions, local testing and deployment. The relay is a separate Worker; building the app or website doesn’t publish it.

<details>
<summary>Website configuration, analytics, and deployment</summary>

The [Mac](https://beepky.app/download/mac), [Windows](https://beepky.app/download/windows), and [Linux](https://beepky.app/download/linux) links redirect to the newest stable release with an installer for that platform on GitHub. Cloudflare caches release metadata for five minutes. No build variable or site rebuild is needed when publishing a release.

The web editor has no analytics. The About and guide pages in production use [PostHog US project 836942](https://us.posthog.com/project/836942). Only after opt-in does the site send page views and download clicks, never editor content or session replay. Cookie settings lets visitors withdraw consent and clears the visitor and session IDs. Analytics is off by default in development. To disable it in a build, set `PUBLIC_POSTHOG_PROJECT_TOKEN` to an empty string. To use a different project, set its public `phc_…` token and `PUBLIC_POSTHOG_REGION` (`us` or `eu`) at build time.

Cloudflare Workers Static Assets serves `apps/beepky/dist` at `beepky.app`. For Workers Builds, connect `aevsai/beepky`, select `main`, and keep the repository root as the working directory. Use `pnpm build:beepky` for the build command (the default `pnpm build` builds the desktop app) and `npx wrangler@4.99.0 deploy` for the deploy command. No signing credentials or app secrets are needed. Keep production deployments restricted to `main`.

</details>

### Test

```sh
pnpm verify:editor                          # types, editor, releases, Git, filesystem, MCP
pnpm --filter @beepky/relay test           # local Worker, OAuth and MCP integration
pnpm --filter @beepky/editor exec playwright install chromium
pnpm test:editor:layouts                     # desktop and iOS bundles at emulated viewport sizes
pnpm test                                   # editor, layouts and the built website browser test
node --test apps/editor/src-tauri/tests/pi-editor.mjs  # optional, requires Pi on PATH
```

For native checks, follow the [release parity checklist](docs/editor-parity.md#release-parity-checklist). Use a disposable folder for manual testing. Git operations are opt-in: trust the repository before enabling them, since hooks and filters can run programs. Desktop MCP reads saved Markdown and CSV files in all connected locations, including those added later. On macOS and Linux, it also reads the open draft in those locations by default. Use **File actions → Pause MCP for this draft** to pause live access. Review rendered proposals or inspect the source diff before accepting them. Only Save writes the draft.

## Project structure

- [`apps/editor`](apps/editor) — React, Vite, and Tauri desktop and mobile editor. [Native commands](apps/editor/src-tauri) handle macOS integration, Git, and MCP.
- [`apps/beepky`](apps/beepky) — [beepky.app](https://beepky.app/), the Astro website.
- [`packages/ui`](packages/ui) — shared editing components, Markdown and CSV conversion, styles, and fonts.
- [`crates/beepky-folders`](crates/beepky-folders) — scoped file access, search, and conflict-checked writes.

## Licensing

Copyright © 2026 Beepky contributors. Sunset photograph by [Artem Evsikov](https://aevsai.me/).

Beepky is **source-available** under the [Apache License 2.0 with Commons Clause 1.0](LICENSE). You can use it at home or at work, customize it, and share it with the required notices. You can sell what you write. The license does not permit selling a product or service whose value comes entirely or substantially from Beepky’s functionality, such as a rebranded copy or paid hosted version.

Earlier license grants are unaffected. Third-party components retain [their own licenses](THIRD_PARTY.md).
