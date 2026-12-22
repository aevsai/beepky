// Cross-build the unsigned Main installers on Apple silicon, outside Infisical.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

const [version, assets] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "beepky-desktop-"));
const read = (file) => readFileSync(file, "utf8");
try {
  // Copy tracked build inputs with the pending version bump, not .git or secrets.
  const files = execFileSync("git", [
    "ls-files",
    "-z",
    "Cargo.toml",
    "Cargo.lock",
    "LICENSE",
    "skills/beepky/SKILL.md",
    "crates",
    "vendor",
    "apps/editor/package.json",
    "apps/editor/src-tauri",
  ]);
  execFileSync("tar", ["-cf", `${dir}/src.tar`, "--null", "-T", "-"], {
    input: files,
  });
  execFileSync("tar", ["-xf", `${dir}/src.tar`, "-C", dir]);
  rmSync(`${dir}/src.tar`);

  // Reuse the installed JS CLI and verify its Linux binding against pnpm's lock.
  const cli = "apps/editor/node_modules/@tauri-apps/cli";
  const v = JSON.parse(read(`${cli}/package.json`)).version;
  const binding = "@tauri-apps/cli-linux-arm64-gnu";
  const pkg = parse(read("pnpm-lock.yaml")).packages[`${binding}@${v}`];
  const bytes = execFileSync(
    "curl",
    [
      "-fsSL",
      `https://registry.npmjs.org/${binding}/-/cli-linux-arm64-gnu-${v}.tgz`,
    ],
    { maxBuffer: 32 << 20 },
  );
  if (
    `sha512-${createHash("sha512").update(bytes).digest("base64")}` !==
    pkg.resolution.integrity
  )
    throw Error("Tauri Linux binding integrity mismatch");
  cpSync(cli, `${dir}/cli`, { recursive: true, dereference: true });
  execFileSync(
    "tar",
    [
      "-xz",
      "-C",
      `${dir}/cli`,
      "--strip-components=1",
      "package/cli.linux-arm64-gnu.node",
    ],
    { input: bytes },
  );

  for (const platform of ["windows", "linux"]) {
    execFileSync(
      "pnpm",
      [
        "--filter",
        "@beepky/editor",
        "build",
        "--outDir",
        `${dir}/apps/editor/${platform}-ui`,
      ],
      {
        env: { ...process.env, TAURI_ENV_PLATFORM: platform },
        stdio: "inherit",
      },
    );
  }
  const rust = read("rust-toolchain.toml").match(/channel = "([\d.]+)"/)[1];
  execFileSync(
    "docker",
    [
      "build",
      "--platform",
      "linux/arm64",
      "-f",
      "apps/editor/scripts/desktop.Dockerfile",
      "--build-arg",
      `RUST_VERSION=${rust}`,
      "--build-arg",
      `VERSION=${version}`,
      "--output",
      `type=local,dest=${assets}`,
      dir,
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
