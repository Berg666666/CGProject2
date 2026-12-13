import { defineConfig } from 'vite';

/**
 * GitHub Pages serves a project site from `/<repo>/`, while dev and a local
 * preview live at the root. The workflow sets GITHUB_PAGES so the same config
 * serves both without hard-coding the repository name in the docs.
 */
const forPages = process.env.GITHUB_PAGES === 'true';

export default defineConfig({
  base: forPages ? '/CGProject2/' : '/',
  build: {
    // three.js alone is ~500 kB minified; splitting it into its own chunk keeps
    // the app chunk small and lets a code change reuse the cached vendor file.
    rollupOptions: {
      output: {
        // Rolldown takes the function form only: a package-name map is
        // rejected at build time.
        manualChunks(id: string) {
          return id.includes('node_modules/three') ? 'three' : undefined;
        },
      },
    },
    chunkSizeWarningLimit: 700,
  },
});
