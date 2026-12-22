import { defineConfig, passthroughImageService } from "astro/config";
import react from "@astrojs/react";

export default defineConfig({
  site: "https://beepky.app",
  integrations: [react()],
  image: { service: passthroughImageService() },
  devToolbar: { enabled: false },
});
