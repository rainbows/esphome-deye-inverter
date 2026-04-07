import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: currentDir,
  plugins: [react()],
  server: {
    port: 4173,
    proxy: {
      "/v1": "http://localhost:4010",
      "/health": "http://localhost:4010"
    }
  },
  resolve: {
    alias: {
      "@web": resolve(currentDir, "src")
    }
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    include: ["src/**/*.test.tsx"]
  }
});
