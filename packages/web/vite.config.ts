import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Builds the web client into dist/. The server serves dist/index.html at
// /r/{id} and the files under dist/assets/ at /assets/.
export default defineConfig({
  root: import.meta.dirname,
  base: '/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The main chunk holds the markdown renderer and code highlighting, which
    // every page needs. Mermaid's large chunks load only for a diagram.
    chunkSizeWarningLimit: 1000,
  },
});
