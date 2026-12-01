# Expertise app

A separate, Georgian-only web app for one job: enter a VIN, get the answer. Three pages: sign in, search, search history.

* Search collects every source on its own (no approval step), gives a **first answer** (guarantee yes/no, kukla yes/no) from the
  history as soon as the sources are in, keeps checking the photos in the background, then shows the **final answer** with every
  damage next to the photo it was seen on. Feedback is optional and opened on request: tick only what is wrong, a comment is optional.
* The answers are written in Georgian by the model itself (no English report, no translation pass).
* API: `/api/expertise/*` in the platform backend (`apps/backend/src/expertise`, tables `ops.expertise_*`,
  migration `platform-db/sql/ops/0400_expertise.sql`). Sign-in, session cookie, CSRF header and roles are the platform's own.

## Run

The company's typefaces (CA Caucasus, Google Sans) are not in the repository. Before building, copy their `.woff2` files
into `src/fonts/` here and in `apps/expert-web/src/fonts/`; `fonts.css` names each file.

    npm ci && npm run build
    PORT=3108 HOST=0.0.0.0 API_URL=http://127.0.0.1:3103 node server.mjs

`server.mjs` (Node built-ins only) serves `dist/` and passes `/api` to the platform API, so the browser sees one origin.
Behind nginx instead: serve `dist/` with `try_files $uri /index.html` and proxy `/api/` to the API.

Backend settings: `EXPERTISE_AI_MODEL` (default `AI_MODEL`), `EXPERTISE_AI_FAKE=true` (canned answers, no Claude call, no spend).

## Tests

* `npm test`: dictionary, formatters, routes, page logic (vitest).
* `tools/stage/expertise-flows.sh <release>` on the host: a private API door with the fake engine, this app in front of it,
  API flows (`apps/backend/test/expertise-flows.js`) and browser flows (`e2e/`), then cleanup.
