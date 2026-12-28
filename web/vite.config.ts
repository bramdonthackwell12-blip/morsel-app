import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  // morsel.config.json sits one folder up, where Claude's cloud task can read it too.
  server: { fs: { allow: [".."] } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // The demo has no account and nothing to keep offline.
      disable: mode === "demo",
      registerType: "prompt",
      includeAssets: ["icons/*.png"],
      manifest: {
        name: "Morsel",
        short_name: "Morsel",
        description: "Personal nutrition tracker",
        start_url: "/",
        display: "standalone",
        background_color: "#FAF9F5",
        theme_color: "#FAF9F5",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        importScripts: ["/push.js"],
      },
    }),
  ],
  // css, so index.test.ts can read the colors.
  test: { include: ["src/**/*.test.ts"], css: true },
}));
