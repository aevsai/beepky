import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { host: process.env.TAURI_DEV_HOST },
  envPrefix: ["VITE_", "TAURI_ENV_PLATFORM"],
});
