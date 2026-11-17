/**
 * Build-time constants of the app. The API location is NOT here: it is runtime config
 * (`window.__VIN_CONFIG__`, read through kit/apiBase.ts), because one image serves every
 * environment (DevOps's contract, docker-entrypoint.d/40-vin-config.sh).
 */

/** The name in the header, the browser tab and the sign-in page. A proper name: never translated. */
export const APP_NAME = 'VIN Central';
