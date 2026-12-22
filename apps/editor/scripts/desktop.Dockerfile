# ARM64 build host, x64 Windows and Debian targets. Never pass signing keys here.
ARG RUST_VERSION
FROM rust:${RUST_VERSION:-1}-bookworm AS tools
RUN rustup target add x86_64-pc-windows-gnu x86_64-unknown-linux-gnu
RUN set -eu; export DEBIAN_FRONTEND=noninteractive; \
    dpkg --add-architecture amd64; apt-get update; \
    apt-get install -y --no-install-recommends nodejs nsis gcc-mingw-w64-x86-64-posix \
        gcc-x86-64-linux-gnu libc6-dev-amd64-cross; \
    # Extract the AMD64 WebKitGTK dependency tree without replacing host tools.
    mkdir -p /sysroot /tmp/debs/partial; touch /tmp/status; \
    apt-get -o APT::Architecture=amd64 -o Dir::State::status=/tmp/status \
        -o Dir::Cache::archives=/tmp/debs --download-only install -y --no-install-recommends \
        libwebkit2gtk-4.1-dev libxdo-dev librsvg2-dev; \
    for deb in /tmp/debs/*.deb; do dpkg-deb -x "$deb" /sysroot; done; \
    rm -rf /tmp/debs /var/lib/apt/lists/*
# Keep absolute library symlinks inside the sysroot. Otherwise ld silently
# falls back to static archives (notably libdbus-1.a) with extra dependencies.
RUN set -eu; \
    for link in /sysroot/lib64/*.so.* /sysroot/usr/lib/x86_64-linux-gnu/*.so; do \
        dest=$(readlink "$link" || true); \
        case "$dest" in /*) ln -sf "/sysroot$dest" "$link" ;; esac; \
    done; \
    printf '%s\n' '#!/bin/sh' 'exec x86_64-linux-gnu-gcc --sysroot=/sysroot -Wl,-rpath-link,/sysroot/usr/lib/x86_64-linux-gnu:/sysroot/lib/x86_64-linux-gnu "$@"' >/usr/local/bin/linux-link; \
    chmod +x /usr/local/bin/linux-link; \
    echo 'int main(){}' | linux-link -x c - -Wl,--no-as-needed -L/sysroot/usr/lib/x86_64-linux-gnu -lwebkit2gtk-4.1 -lgtk-3 -lxdo -ldbus-1 -lm -o /tmp/link-test; \
    x86_64-linux-gnu-readelf -d /tmp/link-test | grep -q 'Shared library: \[libdbus-1.so'
ENV CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=linux-link \
    PKG_CONFIG_ALLOW_CROSS=1 \
    PKG_CONFIG_PATH_x86_64_unknown_linux_gnu=/sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/sysroot/usr/share/pkgconfig \
    PKG_CONFIG_SYSROOT_DIR_x86_64_unknown_linux_gnu=/sysroot \
    CARGO_BUILD_JOBS=5 CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16

FROM tools AS build
ARG VERSION
COPY . /build
WORKDIR /build/apps/editor
RUN --mount=type=cache,target=/build/target --mount=type=cache,target=/usr/local/cargo/registry \
    set -eu; mkdir /out; \
    for target in x86_64-pc-windows-gnu x86_64-unknown-linux-gnu; do \
        node /build/cli/tauri.js build --ci --no-sign --target "$target" \
            --config '{"build":{"beforeBuildCommand":"rm -rf dist && cp -r $TAURI_ENV_PLATFORM-ui dist"}}' -- --locked; \
    done; \
    cp "/build/target/x86_64-pc-windows-gnu/release/bundle/nsis/Beepky_${VERSION}_x64-setup.exe" \
       "/build/target/x86_64-unknown-linux-gnu/release/bundle/deb/Beepky_${VERSION}_amd64.deb" /out/

FROM scratch
COPY --from=build /out/ /
