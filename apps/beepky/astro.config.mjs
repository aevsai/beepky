import { defineConfig, passthroughImageService } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  site: "https://beepky.app",
  integrations: [react(), sitemap()],
  image: { service: passthroughImageService() },
  devToolbar: { enabled: false },
  // Serve these lazy ESM imports directly, outside Vite's versioned dependency cache.
  vite: { optimizeDeps: { exclude: ["pele", "dompurify"] } },
});
