import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The redesigned expertise app (layout B of the design prototype), served under /v2/ by apps/expertise-web/server.mjs next to
 * the first app: one origin, so the platform session cookie, CSRF header and roles apply unchanged.
 * Unit tests have their own config (vitest.config.ts). Nothing here is started on the laptop.
 */
export default defineConfig({
  base: '/v2/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5176,
    proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://127.0.0.1:3103' },
  },
});
