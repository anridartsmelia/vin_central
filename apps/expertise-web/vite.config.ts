import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The expertise app: a separate web app with its own server (server.mjs serves dist/ and passes /api to the platform API),
 * so the browser sees one origin and the platform's session cookie, CSRF header and roles apply unchanged.
 * Unit tests have their own config (vitest.config.ts). Nothing here is started on the laptop.
 */
export default defineConfig({
  base: '/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5175,
    proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://127.0.0.1:3103' },
  },
});
