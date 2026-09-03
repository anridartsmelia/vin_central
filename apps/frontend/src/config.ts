/**
 * Runtime configuration.
 *
 * Read from `window.__VIN_CONFIG__`, which `/config.js` defines before the app
 * bundle loads. In the container that file is regenerated on every start from
 * the `API_BASE_URL` environment variable (see docker-entrypoint.d/), so the
 * same image runs in dev, test and production with no rebuild.
 *
 * Deliberately NOT `import.meta.env`: Vite inlines those at build time, which
 * would bake the URL into the bundle and force one image per environment —
 * making rollbacks ambiguous about which config they carry.
 */
declare global {
  interface Window {
    __VIN_CONFIG__?: { apiBaseUrl?: string };
  }
}

/**
 * Where the API lives.
 *
 * Default `/api` keeps requests same-origin, proxied to the backend by the
 * frontend's nginx — no CORS involved. Point it at an absolute URL
 * (e.g. https://vin-central-api-test.caucasusauto.com/api) to call a different
 * host directly; the backend's FRONTEND_ORIGIN must then allow this origin.
 */
export const API_BASE_URL = (window.__VIN_CONFIG__?.apiBaseUrl?.trim() || '/api').replace(
  /\/+$/,
  '',
);

export {};
