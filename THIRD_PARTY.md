# Bundled third-party sources and fonts

The native workspace uses local, patched copies of two dependencies. Keep their license notices with the source:

- Tao 0.35.3 — [Apache-2.0](vendor/tao-0.35.3/LICENSE), [attribution](vendor/tao-0.35.3/LICENSE.spdx).
- swift-rs 1.0.7 — [MIT](vendor/swift-rs-1.0.7/LICENSE-MIT) or [Apache-2.0](vendor/swift-rs-1.0.7/LICENSE-APACHE).

The editor and website bundle [Geist Sans and Geist Mono](apps/editor/public/licenses/geist-OFL.txt) from Vercel’s `geist` 1.10.0, [Source Serif 4](apps/editor/public/licenses/source-serif-4-OFL.txt) from [Adobe’s 4.005R release](https://github.com/adobe-fonts/source-serif/releases/tag/4.005R) and [Shantell Sans](apps/editor/public/licenses/shantell-sans-OFL.txt) from Fontsource 5.3.1. All four are distributed under the SIL Open Font License 1.1.

Handwritten diagrams use [Rough.js](https://roughjs.com/) 4.6.6 under the [MIT license](apps/editor/public/licenses/roughjs-MIT.txt).

The editor includes [Hugeicons Stroke Rounded](https://hugeicons.com/) under the [MIT license](apps/editor/public/licenses/hugeicons-MIT.txt).

The [Git logo](https://git-scm.com/community/logos) by Jason Long is licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

Additional dependencies resolved by Cargo and pnpm retain their respective licenses. See `Cargo.lock` and `pnpm-lock.yaml` for the versions used.
