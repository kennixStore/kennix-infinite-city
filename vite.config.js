import { defineConfig } from "vite";

// GitHub Pages serves this project below /kennix-infinite-city/.
// Vercel preview deployments serve the same build at the domain root.
export default defineConfig({
  base: (process.env.VERCEL || process.env.CI) ? "/" : "/kennix-infinite-city/"
});
