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
    strictPort: true,
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key}",
        "**/.git/**",
        "**/secrets/**",
        "**/.run/**",
        "**/data/**",
        "**/logs/**",
        "**/knowledge/**"
      ]
    },
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", changeOrigin: false },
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
