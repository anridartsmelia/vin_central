# kit/: what every screen is built from

The Demand Lab's shared kit (it was `src/shared`; the rename to `kit` is the plan's), plus what the unified app
needed. All classes start with `dl-`.

```
tokens.css, kit.css   design tokens (light, dark, Georgian font), the kit's styles
storage.ts            the ONE place localStorage is touched: try/catch, the vp.* key set, migration of demandlab.* and vc.*
apiBase.ts            apiUrl('/auth/me') -> /api/auth/me, mUrl('/models') -> /api/m/models, labUrl('/vinprice') -> /api/m/lab/vinprice;
                      toGatewayUrl maps the Lab's old names (/api/vinprice) onto the gateway
http.ts               request, getJson, postJson: cookie + CSRF header, kinds (auth forbidden busy unavailable notfound invalid error),
                      retries, 202 polling (JobPending), setSessionHandlers; failKind for screens that kept only the text
useApi.ts             fetch hook: lang in the deps, timeout, retry(), stale data kept while reloading, `pending` and `busy` for the waits
route.ts              hash routing, ROUTES, REDIRECTS, useRoute, navigate
i18n/                 LangProvider (dict prop or loadDict), useT, useTp, useTx
fmt.ts, auction.ts    money, dates, ages, auction words
theme.ts              Auto / Light / Dark
explain/              the explanation layer: Num, InfoTip, GlossaryTerm, sheets, Tour, StartHere
ui/                   VerdictCard, AnswerRow, RangeBar, Field, Fold, Segmented, FailState, ServerBanner, ReadAsTable, ...
  JobPending          "Preparing the price", warming, still working (a 202)
  ApiProblem          one panel for every failure kind, from the contract's table
  Toast               ToastProvider + useToast
  DataTable           the one table for records: caption, row headers, sorting, missing last, phone cards
  Lightbox            the one image viewer (modal, focus, keys, zoom)
  useOverlay          one owner for Escape and the scroll lock of stacked overlays
```

## Import rule

Files in `kit/` import only from `kit/`, `i18n/` and `react`. Never from `api/`, `lib/`, `hooks/`, `ui/`, `auth/`,
`shell/` or `features/`. (The Lab kept this rule so a second app could reuse the kit; it also keeps the kit testable
without the app around it. `kit/` -> `../i18n` means the provider in `kit/i18n`, not `src/i18n`.)

## Answers, never guesses

The contract is `docs/contracts/error-and-states.md`. In short: a request is never shown as "cannot value", a zero, an
empty list or a blank. 401 sends the app to the sign-in page at the same address; 403 is its own page; 429 and 503
busy wait the server's number; a 202 is a wait that is shown (`JobPending`), never an answer.
