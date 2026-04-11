import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { getWebRuntimeConfig } from "../../packages/config/src/index";

const currentDir = dirname(fileURLToPath(import.meta.url));
const runtimeConfig = getWebRuntimeConfig();

export default defineConfig({
  root: currentDir,
  plugins: [react()],
  server: {
    port: runtimeConfig.port,
    proxy: {
      "/v1": `http://localhost:${runtimeConfig.apiPort}`,
      "/health": `http://localhost:${runtimeConfig.apiPort}`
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
