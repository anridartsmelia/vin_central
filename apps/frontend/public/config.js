// Default runtime config, used by `npm run dev` and as a fallback.
// The container regenerates this file at startup from $API_BASE_URL —
// see docker-entrypoint.d/40-vin-config.sh. Do not import it from source;
// it is loaded by a plain <script> tag in index.html before the bundle.
window.__VIN_CONFIG__ = { apiBaseUrl: "/api" };
