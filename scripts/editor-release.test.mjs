import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

test("iPad opens additional documents in the existing editor scene", () => {
  const plist = readFileSync("apps/editor/src-tauri/Info.ios.plist", "utf8");
  assert.match(plist, /<key>UIApplicationSupportsMultipleScenes<\/key>\s*<false\s*\/>/);
});

test("iOS replaces desktop capabilities and only connects to the production draft relay", () => {
  const config = (suffix) =>
    JSON.parse(
      readFileSync(`apps/editor/src-tauri/tauri${suffix}.conf.json`, "utf8"),
    );
  const desktop = config("");
  const ios = config(".ios");
  const shared = [
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "dialog:allow-message",
  ];
  const permissions = desktop.app.security.capabilities.flatMap(
    (cap) => cap.permissions,
  );
  for (const grant of [
    ...shared,
    "updater:allow-check",
    "updater:allow-download",
    "updater:allow-install",
  ])
    assert.ok(permissions.includes(grant), grant);
  assert.ok(desktop.plugins.updater.pubkey);
  assert.equal(ios.plugins.updater, null);
  assert.equal(ios.bundle.resources["pi-editor.ts"], null);
  const { capabilities } = ios.app.security;
  assert.equal(capabilities.length, 1);
  assert.deepEqual(capabilities[0].windows, ["main"]);
  assert.equal(capabilities[0].remote, undefined);
  assert.deepEqual(
    capabilities[0].permissions.sort(),
    [
      ...shared,
      {
        identifier: "opener:allow-open-url",
        allow: [{ url: "https://*" }, { url: "http://*" }],
      },
    ].sort(),
  );
  const connections = ({ app }) =>
    app.security.csp
      .match(/(?:^|;)\s*connect-src\s+([^;]+)/)[1]
      .split(/\s+/)
      .sort();
  const ipc = ["http://ipc.localhost", "ipc:"];
  assert.deepEqual(connections(desktop), ipc);
  assert.deepEqual(connections(ios), [...ipc, "wss://mcp.beepky.app"]);
});

test("Quick Look formats Markdown without loading links, images or raw HTML", () => {
  const render = runInNewContext(
    readFileSync("packages/ui/node_modules/marked/lib/marked.umd.js", "utf8") +
      "\n;\n" +
      readFileSync("apps/editor/quick-look/render.js", "utf8"),
  );
  const html = render(`# Hello 🌱

- [x] **done**

[site](https://example.com) ![photo](file:///private.jpg)

<script>alert(1)</script>

<iframe src="/outside"></iframe>`);
  assert.match(html, /<h1>Hello 🌱<\/h1>/);
  assert.match(html, /<strong>done<\/strong>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script|<iframe|<img|href=|https:|file:/i);
});

// Real commits, tags, atomic pushes and retry. Never touch the user's remotes, credentials or apps.
test("Beepky release streams are independent; only complete, tagged assets can be published", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "beepky-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "checkout");
  const env = {
    PATH: `${dir}:${process.env.PATH}`,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    STATE: join(dir, "state"),
    BEEPKY_REPOSITORY: "example/beepky",
  };
  mkdirSync(cwd);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Local");
  git("config", "user.email", "local@example.invalid");
  git("init", "--bare", "-q", join(dir, "origin"));
  git("remote", "add", "origin", join(dir, "origin"));
  const config = "apps/editor/src-tauri/tauri.conf";
  for (const path of [
    "scripts/release-local.sh",
    "apps/editor/scripts/release.mjs",
    "apps/editor/package.json",
    `${config}.json`,
    `${config}.preview.json`,
    "apps/editor/src-tauri/Cargo.toml",
    "Cargo.lock",
  ]) {
    const dest = join(cwd, path);
    mkdirSync(join(dest, ".."), { recursive: true });
    copyFileSync(path, dest);
  }
  writeFileSync(
    join(cwd, "apps/editor/scripts/desktop.mjs"),
    `import {writeFileSync} from 'node:fs';
    const [version,assets]=process.argv.slice(2);
    if(version.endsWith('-preview') || process.env.FAIL_DESKTOP) process.exit(1);
    for(const suffix of ['x64-setup.exe','amd64.deb']) writeFileSync(assets+'/Beepky_'+version+'_'+suffix,suffix);`,
  );
  writeFileSync(join(cwd, ".gitignore"), "target/\n");
  git("add", ".");
  git("commit", "-qm", "Initial");
  git("push", "-q", "origin", "main");
  const fake = (name, body) =>
    writeFileSync(join(dir, name), `#!${process.execPath}\n${body}`, {
      mode: 0o755,
    });
  fake("pnpm", `if(process.env.FAIL_BUILD)process.exit(1);`);
  fake(
    "infisical",
    `const [name,version,,assets]=process.argv.slice(8); const base=name.replaceAll(' ','-')+'_'+version+'_aarch64';
    const fs=require('fs');
    for(const ext of ['.dmg','.app.tar.gz']) fs.writeFileSync(assets+'/'+base+ext,base+ext);
    for(const file of fs.readdirSync(assets)) if(!file.endsWith('.dmg')) fs.writeFileSync(assets+'/'+file+'.sig','signature');`,
  );
  fake(
    "gh",
    `const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),[cmd,op,tag,...args]=process.argv.slice(2);
    const state=process.env.STATE;
    const data=fs.existsSync(state)?JSON.parse(fs.readFileSync(state)):{};
    const row=data[tag];
    if(cmd==='repo' && op==='view'){console.log('example/beepky');process.exit(0)}
    if(cmd==='api'){
      if(op.endsWith('actions/permissions'))console.log(process.env.ACTIONS||'false');
      else console.log(JSON.stringify(Object.values(data).find(v=>v.id===Number(op.split('/').pop()))));
    }else if(op==='list')console.log(JSON.stringify(Object.keys(data).map(tagName=>({tagName}))));
    else if(op==='view')console.log(JSON.stringify({databaseId:row.id}));
    else if(op==='create'){
      if(row||!args.includes('--draft')||!args.includes('--latest=false'))throw Error('wrong draft');
      data[tag]={id:Object.keys(data).length+1,tag_name:tag,draft:true,prerelease:args.includes('--prerelease=true'),assets:[]};
    }else if(op==='upload'){
      for(const file of args.slice(2)){
        row.assets.push({name:path.basename(file),state:'uploaded',digest:'sha256:'+crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')});
        if(process.env.STOP_UPLOAD)break;
      }
    }else if(op==='edit'){
      if(!args.includes('--latest=false')||!args.includes('--draft=false'))throw Error('wrong publication');
      row.draft=false;row.prerelease=args.includes('--prerelease=true');
    }else throw Error('unexpected command');
    fs.writeFileSync(state,JSON.stringify(data));`,
  );
  function release(args, ok = true, extra = {}) {
    const result = spawnSync(
      "bash",
      ["scripts/release-local.sh", "editor", ...args.split(" ")],
      { cwd, env: { ...env, ...extra }, encoding: "utf8" },
    );
    assert.equal(
      result.status === 0,
      ok,
      args + "\n" + result.stdout + result.stderr,
    );
    return result.stdout + result.stderr;
  }
  const state = () => JSON.parse(readFileSync(env.STATE, "utf8"));
  const main = JSON.parse(readFileSync("apps/editor/package.json")).version;
  const next = main.split(".").map(Number);
  next[2]++;
  const tag = "editor-v" + next.join(".");
  assert.ok(release("main patch --dry-run").includes(tag));
  release("preview major --dry-run");
  release("preview minor --dry-run");
  release("main 0.0.0 --dry-run", false);
  release("main 3.0.0-preview --dry-run", false);
  release("preview promote", false);
  release("main publish --dry-run extra", false);
  assert.match(
    release("main patch", false, { BEEPKY_REPOSITORY: "example/other" }),
    /must match the fetch and push origin/,
  );
  release("main patch", false, { ACTIONS: "true" });
  release("main patch", false, { FAIL_BUILD: "1" });
  release("main patch", false, { FAIL_DESKTOP: "1" });
  assert.equal(git("status", "--porcelain"), "");
  assert.equal(git("tag"), "");
  assert.match(
    release("main patch", false, { STOP_UPLOAD: "1" }),
    /Missing release assets/,
  );
  assert.equal(state()[tag].assets.length, 1);
  release("main stage", false);
  release("main retry");
  const uploaded = state()[tag].assets;
  assert.equal(uploaded.length, 7);
  for (const { name } of uploaded.filter((asset) =>
    /\.(gz|exe|deb)$/.test(asset.name),
  ))
    assert.ok(uploaded.some((asset) => asset.name === `${name}.sig`));
  assert.ok(uploaded.some(({ name }) => name.endsWith("_x64-setup.exe")));
  assert.ok(uploaded.some(({ name }) => name.endsWith("_amd64.deb")));
  const changed = state();
  changed[tag].assets[0].digest = "wrong";
  writeFileSync(env.STATE, JSON.stringify(changed));
  release("main publish", false);
  changed[tag].assets = uploaded;
  writeFileSync(env.STATE, JSON.stringify(changed));
  release("main stage");
  assert.equal(state()[tag].prerelease, true);
  release("main promote");
  assert.equal(state()[tag].prerelease, false);
  assert.deepEqual(state()[tag].assets, uploaded);
  release("main promote", false);
  release("preview patch");
  assert.equal(
    git("diff", "--name-only", "HEAD^", "HEAD"),
    `${config}.preview.json`,
  );
  const preview = git("describe", "--tags", "--exact-match");
  assert.match(preview, /^editor-v\d+\.\d+\.\d+-preview$/);
  release("preview publish");
  assert.equal(state()[preview].assets.length, 3);
  assert.equal(state()[preview].prerelease, true);
  assert.equal(state()[preview].draft, false);
  assert.equal(git("status", "--porcelain"), "");
  assert.equal(git("rev-parse", "HEAD"), git("rev-parse", "origin/main"));
});
