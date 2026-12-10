import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the build loads from the Electron app:// protocol, Capacitor (iOS/Android) or any static host.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
});
