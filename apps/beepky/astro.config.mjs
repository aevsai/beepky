import { defineConfig } from "astro/config";
import react from "@astrojs/react";

export default defineConfig({
  site: "https://beepky.app",
  integrations: [react()],
  devToolbar: { enabled: false },
});
