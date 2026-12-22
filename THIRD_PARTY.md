# Bundled third-party sources and fonts

The native workspace uses local, patched copies of two dependencies. Keep their license notices with the source:

- Tao 0.35.3 — [Apache-2.0](vendor/tao-0.35.3/LICENSE), [attribution](vendor/tao-0.35.3/LICENSE.spdx).
- swift-rs 1.0.7 — [MIT](vendor/swift-rs-1.0.7/LICENSE-MIT) or [Apache-2.0](vendor/swift-rs-1.0.7/LICENSE-APACHE).

The editor uses [Inter](packages/ui/src/assets/fonts/Inter-OFL.txt). The website uses [Geist](packages/ui/src/assets/fonts/Geist-OFL.txt) and [Mynerve](packages/ui/src/assets/fonts/Mynerve-OFL.txt). All three font families are distributed under the SIL Open Font License 1.1.

Additional dependencies resolved by Cargo and pnpm retain their respective licenses. See `Cargo.lock` and `pnpm-lock.yaml` for the versions used.
