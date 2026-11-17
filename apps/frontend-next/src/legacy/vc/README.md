# legacy/vc: running vin-central screens inside the unified app

This folder is the foundation that lets a vin-central screen (apps/frontend/src/features/*) run
inside apps/frontend-next with no rewrite: same components, same calls, same copy. It is a bridge:
screens are converted to the kit later, and this folder shrinks to nothing.

```
legacy/vc/
  api/client.ts        vin-central's `api`, `req`, `ApiError`, `waitForWorkerJob` on the kit's fetch
  api/types.ts         copy of apps/frontend/src/api/types.ts
  auth/AuthContext.tsx `useAuth()` -> { user, loading, login, logout, can, atLeast } from the platform session
  ui/**                copies of apps/frontend/src/ui (lang.tsx and useTheme.ts are bridges, see below)
  lib/**               copies of apps/frontend/src/lib (format, glossary)
  features/ai/labels.ts copy (ui/modules.ts imports it)
  VcScope.tsx          the one wrapper: .vc-legacy scope + vin-central stylesheet + ToastProvider
  vc.css               GENERATED scoped stylesheet; do not edit
  vc.source.css        apps/frontend/src/styles.css, the input of vc.css
  sample/VcSamplePage.tsx  the proof page at #/vc-sample (delete with src/features/vc-sample/)
```

## What is different from vin-central

| vin-central | here |
|---|---|
| JWT in localStorage, `Authorization: Bearer` | HttpOnly cookie session; no token anywhere. `tokenStore` and `setUnauthorizedHandler` are no-ops kept for imports |
| `fetch(API_BASE_URL + path)` | the kit's `request` (kit/http.ts): base `/api` (kit/apiBase), `credentials: 'include'`, `X-VC-Csrf: 1` on every non-GET, csrf reload-and-repeat, GET retries on busy/unavailable |
| 401 -> clear token, back to login | 401 -> the app's session flow (sign-in page, then back to the same hash route) |
| `ApiError(message, status)` | same, plus `kind`, `code`, `rid`, `retryAfterS` from the platform error contract (docs/contracts/error-and-states.md); `message` is the server's English sentence |
| timeouts: none | GET 60 s, writes 15 min (collect, AI assess) |
| `AuthProvider` with its own state | `auth/AuthContext.tsx` reads `src/auth` (`useAuth` there). Roles are the same three names. `AuthProvider` is a pass-through |
| `LangProvider`, `vc.lang` in localStorage | `ui/lang.tsx` reads/sets the app's language (kit/i18n). The header EN/KA toggle switches ported screens. `LangProvider` is a pass-through |
| `useTheme()` with `vc.theme` | `ui/useTheme.ts` drives the app's theme (kit/theme) |
| `styles.css` global | `vc.css`: every rule under `.vc-legacy`; the `:root` token blocks are dropped and `../vc-alias.css` maps vin-central's 29 tokens onto the app's (Deep Field, light and dark) |

## Recipe: port one screen (about 10 minutes)

Example: vehicles (apps/frontend/src/features/vehicles) to a new feature folder `src/features/vc-vehicles/`.

1. Copy the folder (pick a NEW folder name; do not reuse a Lab feature name such as `ai`, `car`):
   ```sh
   cp -R apps/frontend/src/features/vehicles apps/frontend-next/src/features/vc-vehicles
   ```
   Old file paths are `src/features/X/File.tsx` and new ones `src/features/<new>/File.tsx`: the same
   depth, so the rewrite is a plain prefix swap.

2. Rewrite the imports (BSD sed on the laptop; use `sed -i` without `''` on Linux):
   ```sh
   cd apps/frontend-next/src/features/vc-vehicles
   sed -i '' -E "s#from '\.\./\.\./(api|ui|lib|auth)/#from '../../legacy/vc/\1/#g" *.ts *.tsx
   sed -i '' -E "s#from '\.\./\.\./config'#from '../../kit/apiBase'#g" *.ts *.tsx   # only if a file used API_BASE_URL: use apiBase()
   ```
   Cross-feature imports (`'../ai/AiPanel'`, `'../vehicles/...'`) must point at wherever that feature
   was ported, e.g. `'../vc-ai/AiPanel'`. List them first:
   `grep -n "from '\.\./[a-z]" *.ts*`. vin-central's own `features/ai/labels` is already here as
   `legacy/vc/features/ai/labels`.

3. A screen stylesheet (only `features/dealers/dealers.css` has one) is scoped on the HOST:
   ```sh
   node scripts/scope-legacy-css.mjs src/features/vc-dealers/dealers.css --out src/features/vc-dealers/dealers.css
   ```
   Everything in apps/frontend/src/styles.css is already in `legacy/vc/vc.css` (VcScope imports it).

4. Add a page file that wraps the screen in VcScope (default export, no props):
   ```tsx
   // src/features/vc-vehicles/Page.tsx
   import VcScope from '../../legacy/vc/VcScope';
   import { VehiclesList } from './VehiclesList';
   export default function Page() { return <VcScope><VehiclesList /></VcScope>; }
   ```
   Anything that calls `useToast()` must be INSIDE VcScope (it provides vin-central's ToastProvider).
   A screen that took props from vin-central's App.tsx (an `onOpen(vin)` etc.) gets them here; read
   the route with `useRoute()` from `src/kit/route` and navigate with `navigate('#/...')`.

5. Register the route: `src/features/vc-vehicles/routes.ts` (found by `import.meta.glob`, see
   src/shell/registry.ts):
   ```ts
   import type { FeatureRoute } from '../../shell/registry';
   const routes: FeatureRoute[] = [
     { pattern: '/vehicles', page: () => import('./Page'), key: 'vc-vehicles', area: 'car', minRole: 'expert' },
     { pattern: '/vehicles/:vin', page: () => import('./Page'), key: 'vc-vehicles', area: 'car', minRole: 'expert' },
   ];
   export default routes;
   ```
   - `pattern`: hash path; `:x` a param, `:x?` optional, trailing `/*` a subtree. Two features
     claiming one pattern throw at load (on purpose). Features match BEFORE the Lab's built-in pages.
   - `area`: `car | market | signals | learn | dealers | admin` (which menu entry lights up).
   - `minRole`: `expert | admin | superadmin`. Default is the area's policy role (dealers: dealers.list,
     admin: users.list = admin). The backend refuses the data either way.
   - Menu: the top-level entries are fixed in src/shell/menu.ts (dealers -> `#/dealers`, admin ->
     `#/admin`). A new top-level entry needs an edit there (owner: shell). A page under an existing
     area just needs its pattern.
   - Access policy: `npm run access:check` compares src/auth/access.generated.ts with
     docs/contracts/route-policy.json; a NEW pattern that the policy does not list may need a policy row
     (owner: contracts) if the check complains.

6. Build and check on the host (never on the laptop):
   ```sh
   tools/sync-stage.sh --label sp-<you>
   ssh $VIN_HOST 'export PATH=~/envs/apps/bin:$PATH; cd ~/platform/releases/sp-<you>/platform/apps/frontend-next \
     && ln -sfn ~/platform/releases/p2int/platform/apps/frontend-next/node_modules node_modules \
     && npx tsc -b && npx vite build && npm run -s i18n:check; npx vitest run'
   ```

## Things porters must know

- Do not import from apps/frontend. Everything shared lives here; if a screen needs another file
  from vin-central's ui/lib, copy it into `legacy/vc/ui|lib` (owner of legacy/**), not into your feature.
- Do not add `Authorization`, `Bearer`, `accessToken` or localStorage tokens anywhere:
  tests/architecture.test.ts fails the build on them. Use `api.*` / `req()` from `legacy/vc/api/client`.
- Login, logout and the user menu are the app's. Drop vin-central's LoginPage, AuthProvider,
  App.tsx header, UserMenu and theme/lang toggles from a port; the shell already has them.
- `api.carfaxPdf()` returns a Blob (cookie auth works for links too now, but the call is unchanged).
- A 202 from a compute route is followed only for GETs (kit behaviour). vin-central's writes return
  their own job ids; `waitForWorkerJob` still polls `/workers/jobs`.
- i18n: vin-central's copy is bilingual in its own tables (`ui/strings.ts` `[en, ka]` pairs, `lib/glossary.ts`,
  `features/ai/labels.ts`); it follows the header toggle through `ui/lang.tsx`. The app's
  `npm run i18n:check` does not know those tables: its regexes read `t('navVehicles')` as an English
  sentence with no Georgian, and `hint: '...'` / `label="..."` as prose. Until scripts/i18n-check.mjs
  exempts ported files (requested in the vc-foundation hand-off), a ported file will fail it. Do NOT
  add vin-central's keys to the app dictionaries.
- Global `@keyframes` in vc.css keep vin-central's names (`rise`, `sk`, `rot`, `pulse`, `fade`, `slidein`, `vc-*`).
  If a Lab animation of the same name changes once a ported page has loaded, rename it in vc.source.css
  and regenerate.
- Brand: the tokens come from the app (kit/tokens.css, Deep Field per D21) via `../vc-alias.css`, so a
  ported screen follows the app's light/dark theme. vin-central's dark-field emission (`--glow`,
  `--field`) is off inside the scope (alias = transparent/none).
- Regenerate vc.css after editing vc.source.css (host only):
  `node scripts/scope-legacy-css.mjs src/legacy/vc/vc.source.css --out src/legacy/vc/vc.css`, then put the
  GENERATED header line back on top.
