import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // One React, also for @paulbayfield/ui.
  resolve: { dedupe: ["react", "react-dom"] },
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? "dev"),
  },
  server: {
    port: 1451,
    strictPort: true,
    // The API server (npm run server) during development.
    proxy: {
      "/api": "http://localhost:8793",
    },
    watch: {
      ignored: ["**/server/**"],
    },
  },
});
