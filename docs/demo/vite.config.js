import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// "omaprox/…" is the plugin itself, two folders up: the page runs its modules.
const plugin = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  resolve: { alias: { omaprox: plugin.replace(/\/$/, "") } },
  server: { fs: { allow: [plugin] } },
  // Relative, so the built site works from any path.
  base: "./",
  build: { assetsInlineLimit: 0 },
});
