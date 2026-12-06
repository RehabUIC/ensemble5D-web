// Vite settings: the dev server (npm run dev) and the build (npm run build).
import { defineConfig } from 'vite';

export default defineConfig({
  // Load files relative to the page ('./'), so the site works at any address:
  // GitHub Pages (https://rehabuic.github.io/ensemble5D-web/), Codespaces, or a folder on disk.
  base: './',
  server: {
    port: 5173,
  },
});
