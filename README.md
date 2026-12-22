# Beepky

A Markdown and CSV editor for the files you already have. Open one file or several folders, write in rich text or source, and save directly to disk. No account, server, or assistant required.

The native app currently targets **macOS on Apple silicon**. Windows, Linux, iOS, and Android are planned, not supported builds. The [website](apps/beepky) includes a browser demo with editable sample files.

[Editor guide](docs/editor.md) · [Release guide](apps/editor/RELEASE.md)

## Run locally

Use Node.js 22.23.4 (`.nvmrc`) and pnpm 11.13.1. For the native app, install Xcode Command Line Tools and Rust via rustup. The toolchain is pinned in `rust-toolchain.toml`.

```sh
pnpm install --frozen-lockfile
pnpm dev              # desktop app
pnpm dev:beepky       # Astro website at http://localhost:4322
```

Run `pnpm dev:editor:preview` instead of `pnpm dev` for a separate app with its own preferences and folder grants. Both dev commands use port 1438.

```sh
pnpm build:editor --debug          # unsigned target/debug/bundle/macos/Beepky.app
pnpm build:editor:preview --debug  # unsigned Beepky Preview.app
pnpm build:beepky                  # static website in apps/beepky/dist
```

The website shows no installer link unless `PUBLIC_BEEPKY_DMG_URL` points to a public HTTPS download at build time. The demo’s download button only exports a local Markdown file.

Optional website analytics: set `PUBLIC_POSTHOG_PROJECT_TOKEN` (Beepky’s public `phc_…` token, never a personal key) and `PUBLIC_POSTHOG_REGION` (`us` or `eu`) at build time. Without a token, analytics stays off. After opt-in, the site sends only page views and demo/download clicks to PostHog. Cookie settings lets visitors withdraw consent. No editor content or session replay is collected.

## Website deployment

Cloudflare Workers Static Assets serves `apps/beepky/dist` at `beepky.app`. For Workers Builds, connect `aevsai/beepky`, select `main`, and keep the repository root as the working directory. Use `pnpm build:beepky` for the build command (the default `pnpm build` builds the desktop app) and `npx wrangler@4.99.0 deploy` for the deploy command. No signing credentials or app secrets are needed. Keep production deployments restricted to `main`.

## Test

```sh
pnpm verify:editor                          # types, editor, releases, Git, filesystem, MCP
pnpm --filter @beepky/site exec playwright install chromium
pnpm test                                   # editor plus the built website and browser test
node --test apps/editor/src-tauri/tests/pi-editor.mjs  # optional, requires Pi on PATH
```

Use a disposable folder for manual testing. Git operations are opt-in: trust the repository before enabling them, since hooks and filters can run programs. MCP reads saved files in a selected location; sharing an unsaved draft requires separate consent. Review proposals before accepting them. Only Save writes the draft.

## Source map

- `apps/editor` — React, Vite, and Tauri. Native commands, macOS integration, Git, and MCP live in `src-tauri`.
- `apps/beepky` — Astro site and interactive demo.
- `packages/ui` — editing components, Markdown and CSV conversion, styles, and fonts shared by the app and demo.
- `crates/beepky-folders` — scoped file access, search, and conflict-checked writes.

## Licensing

Copyright © 2026 Beepky contributors.

Beepky is **source-available** under the [Apache License 2.0 with Commons Clause 1.0](LICENSE). You can use it at home or at work, customize it, and share it with the required notices. You can sell what you write. The license does not permit selling a product or service whose value comes entirely or substantially from Beepky’s functionality, such as a rebranded copy or paid hosted version.

Earlier license grants are unaffected. Third-party components retain [their own licenses](THIRD_PARTY.md).
