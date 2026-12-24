import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig, passthroughImageService } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";

// Astro doesn't emit modulepreload links for page scripts. Start their static
// dependencies (React) alongside the editor, without preloading optional chunks.
const imports = new Map();
const preload = {
  name: "preload-page-imports",
  hooks: {
    async "astro:build:done"({ dir, pages }) {
      for (const { pathname } of pages) {
        const file = new URL(`${pathname}index.html`, dir);
        const html = await readFile(file, "utf8");
        const deps = [...imports]
          .filter(([src]) => html.includes(`src="/${src}"`))
          .flatMap(([, files]) => files);
        if (!deps.length) continue;
        const links = [...new Set(deps)].map((dep) => `<link rel="modulepreload" href="/${dep}">`);
        await writeFile(file, html.replace("</head>", links.join("") + "</head>"));
      }
    },
  },
};

export default defineConfig({
  site: "https://beepky.app",
  integrations: [react(), sitemap(), preload],
  image: { service: passthroughImageService() },
  devToolbar: { enabled: false },
  vite: {
    plugins: [
      {
        name: preload.name,
        generateBundle(_, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type === "chunk" && chunk.isEntry && chunk.imports.length)
              imports.set(chunk.fileName, chunk.imports);
          }
        },
      },
    ],
    // TipTap imports KaTeX eagerly, but only calls its render method from math node views.
    resolve: {
      alias: [
        {
          find: /^katex$/,
          replacement: fileURLToPath(new URL("../../packages/ui/src/lib/lazy-katex.js", import.meta.url)),
        },
      ],
    },
    // Serve these lazy ESM imports directly, outside Vite's versioned dependency cache.
    optimizeDeps: { exclude: ["pele", "dompurify"] },
  },
});
