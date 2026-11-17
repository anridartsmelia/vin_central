import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * One vite build, `npm run build`, into dist/ (DevOps's Dockerfile copies /app/dist into nginx,
 * and Nest's ServeStatic serves the same folder on the host). `base: './'` keeps every asset URL
 * relative, so the build works from any path.
 *
 * `npm run dev` proxies /api to a Nest on the STAGE port by default (3101). Never to the live
 * 3001: set VITE_API_PROXY to override. Nothing here is started on the laptop.
 * Unit tests have their own config (vitest.config.ts).
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://127.0.0.1:3101' },
  },
});
