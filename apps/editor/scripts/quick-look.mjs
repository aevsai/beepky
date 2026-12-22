import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

// Tauri passes the Preview channel's overrides in TAURI_CONFIG.
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const { identifier, productName, version } = {
  ...config,
  ...JSON.parse(process.env.TAURI_CONFIG || "{}"),
};
const bundle = "../../target/quick-look/Markdown.appex";
const contents = `${bundle}/Contents`;
const resources = `${contents}/Resources`;
rmSync(bundle, { recursive: true, force: true });
mkdirSync(`${contents}/MacOS`, { recursive: true });
mkdirSync(resources);
const info = {
  CFBundleDisplayName: productName,
  CFBundleName: productName,
  CFBundleExecutable: "Markdown",
  CFBundleIdentifier: `${identifier}.quicklook`,
  CFBundlePackageType: "XPC!",
  CFBundleShortVersionString: version,
  CFBundleVersion: version,
  LSMinimumSystemVersion: "12.0",
  NSExtension: {
    NSExtensionPointIdentifier: "com.apple.quicklook.preview",
    NSExtensionPrincipalClass: "MarkdownPreview",
    NSExtensionAttributes: {
      QLIsDataBasedPreview: true,
      QLSupportedContentTypes: config.bundle.fileAssociations.find((type) =>
        type.ext.includes("md"),
      ).contentTypes,
      QLSupportsSearchableItems: false,
    },
  },
};
execFileSync(
  "plutil",
  ["-convert", "xml1", "-o", `${contents}/Info.plist`, "--", "-"],
  {
    input: JSON.stringify(info),
  },
);
const marked = "../../packages/ui/node_modules/marked";
copyFileSync(`${marked}/LICENSE.md`, `${resources}/marked-LICENSE.md`);
writeFileSync(
  `${resources}/render.js`,
  [
    readFileSync(`${marked}/lib/marked.umd.js`, "utf8"),
    readFileSync("quick-look/render.js", "utf8"),
  ].join("\n;\n"),
);
execFileSync(
  "xcrun",
  [
    "swiftc",
    "-O",
    "-target",
    "arm64-apple-macos12.0",
    "-application-extension",
    "-parse-as-library",
    "-Xlinker",
    "-e",
    "-Xlinker",
    "_NSExtensionMain",
    "quick-look/Preview.swift",
    "-o",
    `${contents}/MacOS/Markdown`,
  ],
  { stdio: "inherit" },
);
execFileSync(
  "codesign",
  [
    "--force",
    "--sign",
    "-",
    "--entitlements",
    "quick-look/Preview.entitlements",
    bundle,
  ],
  { stdio: "inherit" },
);
