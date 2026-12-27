# Bundled third-party sources and fonts

The native workspace uses local, patched copies of two dependencies. Keep their license notices with the source:

- Tao 0.35.3 — [Apache-2.0](vendor/tao-0.35.3/LICENSE), [attribution](vendor/tao-0.35.3/LICENSE.spdx).
- swift-rs 1.0.7 — [MIT](vendor/swift-rs-1.0.7/LICENSE-MIT) or [Apache-2.0](vendor/swift-rs-1.0.7/LICENSE-APACHE).

The editor uses [Inter](packages/ui/src/assets/fonts/Inter-OFL.txt). The website uses [Geist](packages/ui/src/assets/fonts/Geist-OFL.txt). Both font families are distributed under the SIL Open Font License 1.1.

Editor writing presets bundle the available language subsets of Shantell Sans, Patrick Hand, Courier Prime, Newsreader, IBM Plex Mono, Lora and Kalam via Fontsource (5.3.1; IBM Plex Mono 5.3.2). Their [SIL Open Font License notices](apps/editor/public/licenses/) ship with the editor.

The editor includes [Hugeicons Stroke Rounded](https://hugeicons.com/) under the [MIT license](apps/editor/public/licenses/hugeicons-MIT.txt).

The [Git logo](https://git-scm.com/community/logos) by Jason Long is licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

Additional dependencies resolved by Cargo and pnpm retain their respective licenses. See `Cargo.lock` and `pnpm-lock.yaml` for the versions used.
