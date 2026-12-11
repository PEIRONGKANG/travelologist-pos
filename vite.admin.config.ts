import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The web admin page (admin.html) as its own static site: upload dist-admin/ to e.g. /pos-admin/ on the website.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist-admin',
    emptyOutDir: true,
    rollupOptions: { input: 'admin.html' },
  },
});
