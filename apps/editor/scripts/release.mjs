// Invoked from the repository root by scripts/release-local.sh after its Git checks.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const repo = process.env.BEEPKY_REPOSITORY;
const root = "apps/editor";
const [stream, action, ...flags] = process.argv.slice(2);
const mode = flags.pop();
const preview = stream === "preview";
const config = `${root}/src-tauri/tauri.conf${preview ? ".preview" : ""}.json`;
const read = (path) => readFileSync(path, "utf8");
function check(ok, message) {
  if (!ok) throw Error(message);
}
function run(cmd, ...args) {
  execFileSync(cmd, args, { stdio: "inherit" });
}
function output(cmd, ...args) {
  return execFileSync(cmd, args, { encoding: "utf8" }).trim();
}
function github(...args) {
  return JSON.parse(output("gh", "release", ...args, "--repo", repo));
}
function digest(path) {
  return (
    "sha256:" + createHash("sha256").update(readFileSync(path)).digest("hex")
  );
}
function nextVersion(current) {
  const suffix = preview ? "-preview" : "";
  const base = current.replace(/-preview$/, "");
  const valid = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  check(
    valid.test(base) && current === base + suffix,
    "Wrong version for this stream",
  );
  const parts = base.split(".").map(Number);
  const bump = ["major", "minor", "patch"].indexOf(action);
  const explicit = preview ? action?.replace(/-preview$/, "") : action;
  check(
    bump >= 0 || valid.test(explicit),
    "Expected patch, minor, major or X.Y.Z for this stream",
  );
  const next =
    bump >= 0
      ? parts.map((n, i) => (i < bump ? n : i === bump ? n + 1 : 0))
      : explicit.split(".").map(Number);
  const changed = next.findIndex((n, i) => n !== parts[i]);
  check(
    next.every(Number.isSafeInteger) && next[changed] > parts[changed],
    "Version must increase",
  );
  return next.join(".") + suffix;
}

function install(app, name, identifier) {
  const target = `/Applications/${name}.app`;
  const dir = mkdtempSync("/Applications/.beepky-");
  const backup = `${dir}/previous.app`;
  try {
    run("ditto", app, `${dir}/new.app`);
    if (existsSync(target)) {
      check(
        output(
          "plutil",
          "-extract",
          "CFBundleIdentifier",
          "raw",
          `${target}/Contents/Info.plist`,
        ) === identifier,
        `Another app owns ${target}`,
      );
      renameSync(target, backup);
    }
    try {
      renameSync(`${dir}/new.app`, target);
    } catch (error) {
      if (existsSync(backup)) renameSync(backup, target);
      throw error;
    }
    console.log(`Installed ${target}`);
  } finally {
    if (existsSync(target) || !existsSync(backup))
      rmSync(dir, { recursive: true, force: true });
    else console.error(`Previous app retained at ${backup}`);
  }
}

function main() {
  check(
    ["main", "preview"].includes(stream) &&
      action &&
      ["--plan", "--execute"].includes(mode) &&
      (!flags.length ||
        (mode === "--plan" && flags.length === 1 && flags[0] === "--dry-run")),
    "Usage: pnpm release:local editor main|preview patch|minor|major|X.Y.Z|install|retry|stage|promote|publish [--dry-run]",
  );
  const {
    productName: name,
    version: current,
    identifier,
  } = JSON.parse(read(config));
  check(
    name === (preview ? "Beepky Preview" : "Beepky") &&
      identifier === `app.beepky.editor${preview ? ".preview" : ""}`,
    "Unexpected bundle identity",
  );
  const publishing = ["publish", "stage", "promote"].includes(action);
  check(
    !preview || !["stage", "promote"].includes(action),
    "Only main artifacts can be staged or promoted",
  );
  const bump = !publishing && !["install", "retry"].includes(action);
  const version = bump ? nextVersion(current) : current;
  const tag = `editor-v${version}`;
  const base = `${name.replaceAll(" ", "-")}_${version}_aarch64`;
  const updates = [`${base}.app.tar.gz`];
  if (!preview)
    updates.push(
      `Beepky_${version}_x64-setup.exe`,
      `Beepky_${version}_amd64.deb`,
    );
  const files = [
    `${base}.dmg`,
    ...updates.flatMap((file) => [file, `${file}.sig`]),
  ];
  const dir = resolve("target/beepky");
  const assets = `${dir}/${tag}`;
  const changes = new Map();
  function replace(path, prefix) {
    const original = read(path);
    const needle = prefix + current + '"';
    check(
      original.split(needle).length === 2,
      `Expected exactly one ${current} version in ${path}`,
    );
    changes.set(path, {
      original,
      next: original.replace(needle, prefix + version + '"'),
    });
  }
  if (bump) {
    replace(config, '"version": "');
    if (!preview) {
      replace(`${root}/package.json`, '"version": "');
      replace(
        `${root}/src-tauri/Cargo.toml`,
        'name = "markdown-editor"\nversion = "',
      );
      replace("Cargo.lock", 'name = "markdown-editor"\nversion = "');
    }
  }
  const prerelease = preview || action === "stage";
  if (mode === "--plan") {
    console.log(
      `${flags.length ? "Dry run: " : ""}${name} ${current} → ${version} · ${identifier}`,
    );
    console.log(
      action === "install"
        ? `Sign, notarize and install /Applications/${name}.app`
        : `${repo || "<BEEPKY_REPOSITORY>"} · ${tag} · ${publishing ? `${action} (${prerelease ? "prerelease" : "stable"}, never Latest)` : "GitHub draft"}\n${files.join("\n")}`,
    );
    if (bump)
      console.log(
        `Atomic push: main + ${tag}\nVersion files: ${[...changes.keys()].join(", ")}`,
      );
    return;
  }
  check(action === "install" || repo, "Set BEEPKY_REPOSITORY before releasing");
  const ref = `refs/tags/${tag}`;
  const hashFiles = () =>
    Object.fromEntries(
      files.map((file) => [file, digest(`${assets}/${file}`)]),
    );
  if (bump || action === "install") {
    const head = output("git", "rev-parse", "HEAD");
    if (bump)
      check(!output("git", "tag", "--list", tag), `${tag} already exists`);
    mkdirSync(dir, { recursive: true });
    const lock = `${dir}/building`;
    mkdirSync(lock);
    let committed = false;
    try {
      process.env.CARGO_TARGET_DIR = dir;
      process.env.CARGO_BUILD_JOBS ??= "1";
      const args = preview
        ? ["--config", "src-tauri/tauri.conf.preview.json"]
        : [];
      for (const [path, { next }] of changes) writeFileSync(path, next);
      run(
        "pnpm",
        "--filter",
        "@beepky/editor",
        "tauri",
        "build",
        "--ci",
        "--target",
        "aarch64-apple-darwin",
        "--no-bundle",
        ...args,
        "--",
        "--locked",
      );
      if (bump) {
        mkdirSync(assets, { recursive: true });
        if (!preview)
          run("node", `${root}/scripts/desktop.mjs`, version, assets);
      }
      run(
        "infisical",
        "run",
        "--env=prod",
        "--tags=cicd",
        "--",
        "bash",
        `${root}/scripts/sign.sh`,
        name,
        version,
        identifier,
        bump ? assets : "",
        ...args,
      );
      if (!bump)
        return install(
          `${dir}/aarch64-apple-darwin/release/bundle/macos/${name}.app`,
          name,
          identifier,
        );
      const hashes = hashFiles();
      check(
        output("git", "rev-parse", "HEAD") === head &&
          output("git", "branch", "--show-current") === "main",
        "Branch changed while building",
      );
      check(
        !output(
          "git",
          "status",
          "--porcelain",
          "--",
          ".",
          ...[...changes.keys()].map((path) => `:(exclude)${path}`),
        ),
        "Checkout changed while building",
      );
      for (const [path, { next }] of changes)
        check(read(path) === next, `${path} changed while building`);
      run(
        "git",
        "commit",
        "--only",
        "-m",
        `release: ${tag}`,
        "--",
        ...changes.keys(),
      );
      committed = true;
      run("git", "tag", "-a", tag, "-m", JSON.stringify(hashes));
      run("git", "push", "--atomic", "origin", "HEAD:refs/heads/main", ref);
    } finally {
      rmSync(lock, { recursive: true });
      if (!committed)
        for (const [path, { original, next }] of changes)
          if (read(path) === next) writeFileSync(path, original);
    }
  }
  // Pin publication to the checked-in stream version and the remote annotated tag.
  const tagId = output("git", "rev-parse", ref);
  check(
    output("git", "ls-remote", "--refs", "origin", ref) === `${tagId}\t${ref}`,
    `Verify the remote tag ${tag}`,
  );
  const hashes = JSON.parse(
    output("git", "for-each-ref", "--format=%(contents:subject)", ref),
  );
  check(
    isDeepStrictEqual(Object.keys(hashes).sort(), [...files].sort()),
    "Unexpected tag manifest",
  );
  if (!publishing) {
    check(
      isDeepStrictEqual(hashes, hashFiles()),
      "Local files differ from the tagged release",
    );
    const drafts = github(
      "list",
      "--limit",
      "100",
      "--json",
      "tagName,isDraft",
    );
    if (!drafts.some((r) => r.tagName === tag)) {
      run(
        "gh",
        "release",
        "create",
        tag,
        "--repo",
        repo,
        "--verify-tag",
        "--draft",
        "--latest=false",
        `--prerelease=${preview}`,
        "--title",
        `${name} ${version}`,
        "--notes",
        [
          `**macOS (Apple silicon):** Open the signed and notarized DMG and drag ${name} to Applications.`,
          ...(preview
            ? []
            : [
                "**Windows (x64, experimental):** Run the unsigned setup EXE. WebView2 is required. MCP can read saved files; live draft sharing is unavailable.",
                "**Linux (amd64, experimental):** Install the unsigned Debian package with `sudo apt install ./Beepky_" +
                  version +
                  "_amd64.deb`.",
              ]),
          "**SHA-256**\n```text\n" +
            files
              .map((file) => `${hashes[file].slice(7)}  ${file}`)
              .join("\n") +
            "\n```",
        ].join("\n\n"),
      );
    }
  }
  function inspect() {
    const { databaseId } = github("view", tag, "--json", "databaseId");
    const release = JSON.parse(
      output("gh", "api", `repos/${repo}/releases/${databaseId}`),
    );
    check(
      release.tag_name === tag &&
        (action === "promote"
          ? !release.draft && release.prerelease
          : release.draft && release.prerelease === preview),
      "Unexpected release or publication state",
    );
    for (const asset of release.assets)
      check(
        files.includes(asset.name) &&
          asset.state === "uploaded" &&
          asset.digest === hashes[asset.name],
        `Unexpected or incomplete asset: ${asset.name}`,
      );
    return files.filter((file) => !release.assets.some((a) => a.name === file));
  }
  const missing = inspect();
  if (!publishing && missing.length)
    run(
      "gh",
      "release",
      "upload",
      tag,
      "--repo",
      repo,
      ...missing.map((file) => `${assets}/${file}`),
    );
  check(!inspect().length, "Missing release assets");
  if (publishing)
    run(
      "gh",
      "release",
      "edit",
      tag,
      "--repo",
      repo,
      "--verify-tag",
      "--draft=false",
      `--prerelease=${prerelease}`,
      "--latest=false",
    );
  console.log(
    `${publishing ? "Published" : "Review draft"}: https://github.com/${repo}/releases/tag/${tag}`,
  );
}
try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
