# UX refactor - binding spec (2026-10-21, deadline 12:35 UTC)

Scope: apps/frontend-next only. Brand D21 "Deep Field" is fixed (VIN Central, indigo square car mark, cool paper /
deep-field dark, indigo = actions only, good/warn/bad/live one meaning each, Barlow Condensed / IBM Plex Sans /
IBM Plex Mono / Noto Sans Georgian, light + dark, glow only for live work and the verdict). D22 is fixed: the Car page
IS the Full VIN report. Better visuals = better inside this brand. Readers are traders, dealer managers, admins:
plain words, verdict first, every number explained (Num / InfoTip / GlossaryTerm). New KA strings = [native] drafts,
terms per docs/ka-terms-binding.md. DevOps files stay byte-identical. Build/screens on the host only, own release label.

## 1. Target navigation (KIT owns)

ONE primary menu, one row, same order for every role, entries hidden by role (never greyed):

| # | Entry      | href          | Roles                     | Contains                                                  |
|---|------------|---------------|---------------------------|-----------------------------------------------------------|
| 1 | Car        | #/car         | expert, admin, superadmin | VIN answer + full report (D22), My reports, compare, simulate |
| 2 | All cars   | #/vehicles    | expert+                   | vehicles, listings (myauto.ge), VC AI                      |
| 3 | Market     | #/market      | expert+                   | market, signals, emerging, volume                          |
| 4 | Dealers    | #/dealers     | expert+ (masking D7)      | dealer list, profile, matches                              |
| 5 | Learn      | #/learn       | expert+                   | learn, methods, explain, glossary                          |
| 6 | Admin      | #/admin       | admin, superadmin         | users, ops, audit, settings, layout                        |

- No second tier: kill the "header row + account-menu overflow" split (menu.ts HEADER_MAX / headerMax). Desktop
  >=1024: all entries in the header row; KA uses the condensed label set (short KA labels, `menuShort` key) instead of
  overflowing. <1024: bottom bar shows Car, All cars, Market, Dealers + "More" sheet (Learn, Admin). Account menu
  holds only user, language, theme, sign out.
- Signals is NOT a top entry any more; it is a tab inside Market (tabs = PageHeader `tabs`).
- D22: exactly ONE "Car" entry, no "Report" entry. #/report, #/report/<id>, #/report/list redirect (features/redirects)
  to #/car/report/<id> and #/car/reports. Permanent link: #/car/vin/<VIN>?r=<id>.
- Home: signed-in landing is #/home (a short start page: VIN box + 3 recent reports + data freshness), NOT a silent
  jump to #/car. The VIN box on home submits to #/car/vin/<VIN>.
- Tab title: `<page title> - VIN Central` (KA: `<page title> - VIN Central`), set by PageHeader via document.title; no
  "vite", no route key, no "Demand Lab".

## 2. Kit contract (KIT delivers in its first 20 minutes) - also in src/kit/README-components.md

All exported from `src/kit/ui/index.ts`. Tokens only from kit/tokens.css; no new colours.

- `PageHeader({ title, sub?, dataDate?, source?, actions?, tabs?, back? })` - Barlow Condensed title (one size for
  every page), plain one-line `sub`, `dataDate` rendered "Data as of <date>" + `source` chip, `actions` right-aligned
  (wraps under the title <640px), `tabs: {id,label,href,active}[]`, sets document.title.
- `Section({ title, sub?, dataDate?, source?, status?, actions?, children, id? })` - the card every page uses.
  `status: 'idle'|'loading'|'ready'|'empty'|'error'|'live'`; shows its own progress line (live glow only when 'live').
- `StatTile({ label, value, unit?, sub?, tone?: 'good'|'warn'|'bad'|'neutral', term?, num? })` - big mono number,
  label in Plex Sans, `term` -> GlossaryTerm, `num` -> NumberSheet explanation. `StatRow({ children })` = responsive grid
  (4 / 2 / 1 columns at >=1024 / >=640 / <640).
- `DataTable` (existing) gains `cardsBelow?: number = 640`, `primary?: string` (column shown as card title),
  `dense?: boolean`, `onRowClick?`. Under `cardsBelow` it renders each row as a card (primary as title, other
  columns as label/value pairs); never a horizontally clipped table. Numeric columns mono, right-aligned.
- `EmptyState({ title, body?, action? })`, `LoadingState({ what, lines? })` (wraps Skeleton, says what is loading,
  and after 12 s switches to "still working - <what>" + Retry; no infinite skeleton), `ErrorState` = existing
  FailState/ApiProblem re-exported under this name. One of these MUST replace every bare spinner/skeleton.
- `.vc-legacy` bridge: kit.css maps legacy h1/h2/.card/.panel/table/.btn under `.vc-legacy` to the kit type scale,
  Section card look and DataTable look (font, radius, border, spacing). This is the cheap fix for "ported screens
  look different"; feature owners then replace screens with PageHeader/Section where they touch them.

## 3. Per-area changes (one worker, ~40 min P1; P2 only if time remains)

KIT (src/kit/**, src/shell/**, src/features/{home,redirects}/**, index.html, src/main.tsx)
- P1: section 2 components; one-tier menu (menu.ts, Nav.tsx, Header.tsx, UserMenu.tsx); remove Signals and Report
  entries; redirects for #/report*; home page as landing; document.title; .vc-legacy bridge CSS; index.html title
  "VIN Central".
- P2: KA short labels review; "More" sheet polish; focus/keyboard order in the header.

APPRAISAL (features/{car,carmodel,price,vinprice,compare,decide,simulate,unit,report})
- P1 (D22): Car page = verdict hero (unchanged fast path) + free report sections rendered automatically below it
  (Facts & history, Price & methods, Market, Dealers likely to buy), each a `Section` with status/dataDate/source;
  paid modules as "Add to this report" ticks (reuse-first defaults, role rules, spend cap, confirm dialog;
  AutoHelperBot shown unavailable); route carries report id (#/car/vin/<VIN>?r=<id>, #/car/report/<id>);
  Print / Save as PDF button in PageHeader actions; "My reports" tab inside Car (#/car/reports). Full report
  buttons in All cars drawer / Car page per REPORT-* hand-offs point to #/car routes. features/report keeps its
  api.ts/types and becomes the section implementation, no own menu entry.
- P2: print stylesheet polish; compare/simulate as PageHeader tabs.

INSIGHTS (features/{market,signals,emerging,volume,learn,explain})
- P1: Market request burst: one summary call on load, per-section fetch only when the Section scrolls into view
  (IntersectionObserver) and dedupe identical requests; every skeleton -> LoadingState with timeout/Retry.
  Learn > Methods: stop the 64 calls - load the method list once, details on expand. Signals/Emerging/Volume become
  Market tabs. PageHeader with dataDate on each.
- P2: StatTile rows on Market top; KA leftovers in chart captions.

CARS (features/{vehicles,listings,vcai} + src/legacy/vc/**)
- P1: PageHeader + Section wrappers for All cars, Listings, VC AI; tables -> DataTable (cardsBelow 640) or, where a
  legacy table stays, the .vc-legacy bridge; remaining English strings in KA mode moved to i18n with [native] drafts;
  VehicleDrawer "Full report" -> #/car/vin/<VIN>.
- P2: filters in a collapsible Fold on mobile.

DEALERS (features/dealers)
- P1: PageHeader, list as DataTable cardsBelow, profile StatRow (purchases, typical price, top makes), "matching lots"
  Full report -> #/car; D7 masking kept; KA strings.
- P2: IMDb-style match score explained via InfoTip.

ADMIN (features/{admin,ops})
- P1: all admin/ops tables to DataTable with cardsBelow (fixes the 375px cut-off); PageHeader per screen; Admin tabs
  (Users, Ops, Audit, Layout, Settings) via PageHeader tabs; KA strings.
- P2: StatRow on ops health; empty states with action.

## 4. Ownership (exact; edit nothing else, put requests in your hand-off)

| Task      | Owns                                                                                      |
|-----------|-------------------------------------------------------------------------------------------|
| KIT       | src/kit/**, src/shell/**, src/features/{home,redirects}/**, index.html, src/main.tsx      |
| appraisal | src/features/{car,carmodel,price,vinprice,compare,decide,simulate,unit,report}/**         |
| insights  | src/features/{market,signals,emerging,volume,learn,explain}/**                           |
| cars      | src/features/{vehicles,listings,vcai}/**, src/legacy/vc/**                                |
| dealers   | src/features/dealers/**                                                                   |
| admin     | src/features/{admin,ops}/**                                                               |

Features move their own menu entry/area via their routes.ts `menu`; only KIT edits menu.ts/registry.ts. Until KIT's
components land, feature tasks may use existing kit pieces and switch over when the build has them (import from
'../../kit/ui').

## 5. Acceptance (screenshots: EN + KA, light + dark, 1440 and 375, expert and admin)

- Every page: one menu row (no overflow tier, no "Report", no top "Signals"); PageHeader with title + "Data as of" +
  source; tab title "<page> - VIN Central"; no horizontal page scroll at 375; no English words in KA except brand,
  VIN, makes/models and units; no skeleton older than 12 s without text.
- Home (#/home): VIN box, recent reports, freshness - not an automatic #/car redirect.
- Car (#/car/vin/<VIN>): verdict hero on top with bid limit, Solid/Rough/Guess, resale, time to sell; below it the four
  free Sections each with status, data date, source; "Add to this report" paid ticks with cost and cap; Print
  button; URL contains the report id. #/report/<id> lands here. "My reports" list reachable inside Car.
- All cars / Listings: same card/table look as kit pages; at 375 rows are cards; drawer "Full report" opens Car.
- Market: loads with <= ~6 initial API calls (network log), sections fill or show Empty/Error; Signals is a tab.
- Learn > Methods: <= 3 calls on load.
- Dealers: list + profile with StatRow; masked names for expert.
- Admin (375): users and ops tables as cards, nothing cut; tabs visible.
- Brand: only indigo actions, status colours one meaning, glow only on live job and verdict; both themes legible.
