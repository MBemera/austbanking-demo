import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  root: ".",
  test: {
    exclude: ["**/node_modules/**", "**/dist/**", "**/web/dist/**"],
    setupFiles: ["server/tests/setup.ts"]
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/ws": {
        target: "ws://127.0.0.1:8787",
        ws: true
      }
    }
  },
  build: {
    outDir: "web/dist",
    emptyOutDir: true
  }
});
