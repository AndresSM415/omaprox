import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// "omaprox/…" is the plugin itself, two folders up: the page runs its modules.
const plugin = fileURLToPath(new URL("../..", import.meta.url));

// The stars as of this build. The page asks again when it opens, and shows these
// when it gets no answer. A build without a network has none, and shows none.
const stars = await fetch("https://api.github.com/repos/AndresSM415/omaprox", { signal: AbortSignal.timeout(5000) })
  .then((answer) => answer.json()).then((repo) => (Number.isInteger(repo.stargazers_count) ? repo.stargazers_count : null)).catch(() => null);

export default defineConfig({
  define: { __STARS__: JSON.stringify(stars) },
  resolve: { alias: { omaprox: plugin.replace(/\/$/, "") } },
  server: { fs: { allow: [plugin] } },
  // Relative, so the built site works from any path.
  base: "./",
  build: { assetsInlineLimit: 0 },
});
