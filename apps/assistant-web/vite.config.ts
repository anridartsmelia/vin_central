import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The chat app: a separate web app, served by the same Nest process under /chat/ (SERVE_CHAT_DIR), so it shares the
 * origin, the session cookie, CSRF and roles with the main app. `base: '/chat/'` makes every asset URL absolute under that path.
 * Unit tests have their own config (vitest.config.ts). Nothing here is started on the laptop.
 */
export default defineConfig({
  base: '/chat/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5174,
    proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://127.0.0.1:3103' },
  },
});
