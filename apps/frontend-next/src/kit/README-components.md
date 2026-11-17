# Kit components - contract for the UX refactor (2026-10-21)

Source of truth: docs/ux/UX-REFACTOR.md section 2. KIT task implements; all exported from src/kit/ui/index.ts.
Brand D21 tokens only (kit/tokens.css). Feature tasks import from '../../kit/ui'.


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


## Status: DELIVERED (KIT task, 2026-10-21)

Import everything from `'../../kit/ui'` (from a feature folder). Implemented in `kit/ui/Page.tsx`
(+ `DataTable.tsx`), styles at the end of `kit/kit.css`. Existing kit APIs are unchanged.

```tsx
import { PageHeader, Section, StatTile, StatRow, EmptyState, LoadingState, ErrorState, DataTable } from '../../kit/ui';

<PageHeader
  title={t('Market')}                       // the page h1; also sets the tab title "<title> - VIN Central"
  sub={t('How many cars of each kind will sell in the coming months.')}
  dataDate={meta.asof}                       // 'YYYY-MM-DD' (or Date) -> "Data as of 12 Oct 2026"
  source={t('Company sales')}                // shown as a chip
  actions={<button className="dl-btn">{t('Print')}</button>}
  tabs={[{ id: 'market', label: t('Market'), href: '#/market', active: true },
         { id: 'signals', label: t('Signals'), href: '#/signals' }]}
  back={{ href: '#/car', label: t('Car') }}  // optional
/>

<Section title={t('Facts and history')} sub={t('...')} status={q.loading ? 'loading' : 'ready'}
         dataDate={x.asof} source="NHTSA" actions={<a className="dl-link" href="...">...</a>} id="facts">
  {q.loading ? <LoadingState what={t('the vehicle record')} onRetry={q.reload} />
   : q.error ? <ErrorState what={t('the vehicle record')} error={q.error} onRetry={q.reload} />
   : !rows.length ? <EmptyState title={t('No auction history')} body={t('...')} />
   : <DataTable columns={cols} rows={rows} rowKey={(r) => r.id} caption={t('Auctions')} primary="lot" onRowClick={open} />}
</Section>

<StatRow>
  <StatTile label={t('Purchases')} value="1,204" sub={t('last 12 months')} />
  <StatTile label={t('Bid limit')} num={{ value, fmt: 'usd', explain: SPEC, data }} tone="good" term="max_bid" />
</StatRow>
```

Notes
- `PageHeader` renders the page's only `h1`; do not add another. Put it first inside `<main className="dl-page ...">`.
- `Section.status`: `'live'` is the only status that glows (emission is semantic); use it only for running jobs.
- `StatTile.num` takes the props of kit/explain `Num` (value, fmt, explain, data); it wins over `value`.
- `LoadingState({ what, lines?, onRetry?, after? })`: says "Loading <what>"; after 12 s "Still working: <what>" + Try again
  (onRetry, else page reload).
- `ErrorState` is `FailState` (`{ what, onRetry?, error? }`).
- `DataTable` new optional props: `cardsBelow` (default 640; 0 = never), `primary` (card title column key; default
  the first column), `dense`, `onRowClick(row)` (rows and cards become keyboard-reachable buttons).
- `.vc-legacy` bridge is in kit.css (prefixed `.dl-shell .vc-legacy`): h1/h2 display face and scale, `.card`/`.panel`
  look, `.mtable` header/cell look, `.btn` height/radius, no uppercase in Georgian, wide legacy tables scroll inside
  their card instead of the page.
- Strings these components show (KA in features/home/i18n/home.ka.ts): 'Data as of {date}', 'Source',
  'Parts of this page', 'Not started', 'Loading', 'No data', 'Could not load', 'Working on it',
  'Loading {what}', 'Still working: {what}', 'Try again'.
