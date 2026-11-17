# apps/frontend-next: the one web app

React + Vite, no UI or chart library. This is the Demand Lab frontend (its shell, its kit, its hash router, its
Explain layer, its Georgian gate) with what the unified platform adds: the cookie session and sign-in page, the
role-aware menu, the gateway routes, and the waiting states of the compute path. After cutover it is swapped into
`apps/frontend`, which is why DevOps's files here are **byte-identical** copies (see below).

Nothing in this folder runs on the laptop. Build, tests and the browser all run on the GPU host:
`tools/sync-stage.sh --label p29`, then `tools/ci-host.sh P2.9` (the plan's verification).

```
src/main.tsx            migrateStorage(), then App
src/App.tsx             providers: Lang > Toast > Auth > AuthGate > Explain > Car > Tour > Shell
src/config.ts           APP_NAME
src/auth/               the session (cookie), the sign-in page, 401 and 403 states, RequireRole, the access policy
src/kit/                the Lab's kit (was src/shared) + http, storage, apiBase, JobPending, ApiProblem, Toast,
                        DataTable, Lightbox, useOverlay. README in kit/README.md
src/shell/              header, role-aware menu, bottom nav, routes, the feature registry, states, tour
src/features/<name>/    one folder per screen. routes.ts and i18n/<name>.ka.ts are found by import.meta.glob
src/legacy/             .vc-legacy: token aliases for the ported vin-central screens, the scope wrapper
src/i18n/               the Georgian dictionaries (one file per package); loaded only when Georgian is shown
src/api/client.ts       the Lab's typed calls (old route names, routed through the gateway)
scripts/                i18n-check, tips-check, scope-legacy-css, gen-access-stopgap, codemod-lab-copy (done once)
tests/                  unit tests (vitest)
e2e/                    browser tests (playwright 1.47.0, chromium-1134) and the stub door they run against
```

## What belongs to whom

| Folder | Owner | Note |
| --- | --- | --- |
| everything except `src/features/**` | this foundation | |
| `src/features/**` | the screen's own package (Car, Market ...) | today it holds the Lab's screens exactly as they were, copied; only the import path `shared` -> `kit` and the storage keys changed (mechanically). The registry means a screen takes over its address by adding `routes.ts`, not by editing `shell/routes.tsx` |
| `Dockerfile`, `nginx.conf`, `.dockerignore`, `.gitlab-ci.yml`, `docker-entrypoint.d/40-vin-config.sh` | DevOps | copied byte for byte from `apps/frontend`; `tools/ci/P2.9.sh` compares them and `deploy/devops-owned.sha256` pins them. Never edit |
| `public/config.js` | | the runtime config default (`window.__VIN_CONFIG__.apiBaseUrl`); the container regenerates it from `$API_BASE_URL` |

## How a screen joins the app

1. `src/features/<name>/routes.ts`

   ```ts
   import type { FeatureRoute } from '../../shell/registry';
   const routes: FeatureRoute[] = [
     { pattern: '/dealers',     page: () => import('./DealersPage'),  key: 'dealers', area: 'dealers' },
     { pattern: '/dealers/:id', page: () => import('./DealerPage'),   key: 'dealer',  area: 'dealers' },
   ];
   export default routes;
   ```

   The page is a default export with no props that reads its own route with `useRoute()`. A route in the `dealers`
   or `admin` area is gated by the access policy even if it says nothing (`minRole` overrides). Two features
   claiming one pattern is a build-time error.
2. `src/features/<name>/i18n/<name>.ka.ts` exports `KA` (English sentence -> Georgian). Merged into the dictionary
   when Georgian is shown. `npm run i18n:check` reads it.
3. Data: `useApi((signal, hooks) => getJson<T>(url, { signal, ...hooks }), [deps])`, and render the states with
   `ApiProblem` (a failure), `JobPending` (a 202) and `Skeleton` (loading). A request that answers 202 is followed
   by the kit; pass `hooks` to show the wait. Never read a status number: switch on `kind`.
4. Never touch `localStorage` (the checker fails the build): `kit/storage`. Keys start with `vp.`.
5. Money, dates, numbers: `kit/fmt`, `<Num explain=...>`. Controls: inside `<Field>`.

## Routes the app calls (the contract the backend serves)

```
POST /api/auth/login   POST /api/auth/logout   GET /api/auth/me          cookie vc_session_stage on stage, Bearer is never used by the page
GET  /api/m/lab/<x>    the 26 Demand Lab routes (docs/contracts/route-policy.json), old names are mapped by kit/apiBase.ts
GET  /api/m/models  /api/m/models/<id>  /api/m/glossary                   the Explain registry
GET  /api/jobs/<id>    the status_url of a 202, answered by Nest
every request: credentials 'include'; non-GET adds X-VC-Csrf: 1; Accept: application/json
```

## Checks

```
npm ci && npm run build        tsc -b && vite build -> dist/
npm run i18n:check             missing Georgian, bare prose, duplicates, glued suffixes, the retired-word ban list
npm run tips:check             Num needs explain, controls need a Field, no native title=, no direct localStorage
npm run access:check           src/auth/access.generated.ts equals docs/contracts/route-policy.json
npm test                       vitest
npm run test:e2e               playwright (needs LD_LIBRARY_PATH and FONTCONFIG_FILE, see tools/ci/P2.9.sh)
```
