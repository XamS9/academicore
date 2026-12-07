import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

// Monorepo root `.env` (VITE_*) — same file as backend; default Vite cwd is apps/frontend only.
const monorepoRoot = path.resolve(__dirname, "../..");

// The dev proxy follows the backend's own PORT (apps/backend/.env), so both stay in step.
const backendPort =
  loadEnv("development", path.resolve(__dirname, "../backend"), "").PORT ?? "3000";

export default defineConfig({
  envDir: monorepoRoot,
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: `http://localhost:${backendPort}`,
        changeOrigin: true,
      },
    },
  },
});
