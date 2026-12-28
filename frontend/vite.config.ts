import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

const api = process.env.QUITS_API ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false, // registered in main.tsx: inline scripts are not allowed by the page's policy
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Quits",
        short_name: "Quits",
        description: "Photograph the bill. The split comes up.",
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#ffffff",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,woff2}"],
        navigateFallbackDenylist: [/^\/(api|static|healthz)/],
        runtimeCaching: [
          {
            // The last known groups, for a place without signal. Cleared when signing out.
            urlPattern: ({ url, request }) =>
              request.method === "GET" && /^\/api\/v1\/(me|groups|groups\/[0-9a-f-]{36})$/.test(url.pathname),
            handler: "NetworkFirst",
            options: { cacheName: "quits-data", networkTimeoutSeconds: 4 },
          },
        ],
      },
    }),
  ],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: { proxy: { "/api": api, "/static": api } },
  test: { include: ["src/**/*.test.ts"] },
});
