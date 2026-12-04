// Vite settings: the dev server (npm run dev) and the build (npm run build).
import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves the site at https://rehabuic.github.io/ensemble5d-web/,
  // so every file the page loads must start with this path.
  base: '/ensemble5d-web/',
  server: {
    port: 5173,
  },
});
