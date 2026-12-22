---
status: active
verified: 2026-12-22
sources:
  - LICENSE
  - apps/beepky/src/pages/license.txt.ts
  - Cargo.toml
  - apps/editor/src-tauri/Cargo.toml
  - crates/beepky-folders/Cargo.toml
  - apps/editor/src-tauri/tauri.conf.json
  - apps/editor/src-tauri/tauri.conf.preview.json
---

# License metadata and the app bundle are separate

Both Rust packages inherit the workspace `license-file` rather than a plain Apache identifier, which would omit the Commons Clause. The Tauri resource map puts that file in `Contents/Resources/LICENSE` for Main and Preview, and Astro serves the same text at `/license.txt`.
