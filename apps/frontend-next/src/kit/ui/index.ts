/** Answer layout and form primitives (spec 6). */
export { default as VerdictCard } from './VerdictCard';
export type { VerdictTone } from './VerdictCard';
export { default as AnswerRow } from './AnswerRow';
export { default as MoreDivider } from './MoreDivider';
export { default as RangeBar } from './RangeBar';
export { default as ChanceMeter, chanceWord, CHANCE_LIKELY, CHANCE_UNLIKELY } from './ChanceMeter';
export { default as Field } from './Field';
export { default as NumberInput } from './NumberInput';
export { default as Segmented } from './Segmented';
export { default as Fold } from './Fold';
export { WarnBox, HatchedBox } from './WarnBox';
export { default as FailState, Skeleton } from './FailState';
export { default as ServerBanner } from './ServerBanner';
export { default as ChartFrame } from './ChartFrame';
export { default as ReadAsTable } from './ReadAsTable';
export type { TableCol } from './ReadAsTable';
export { useWidth } from './useWidth';
export * as icons from './icons';
export { default as ComingSoon } from './ComingSoon';
// Added by the unified app
export { default as JobPending } from './JobPending';
export { default as ApiProblem } from './ApiProblem';
export { ToastProvider, useToast } from './Toast';
export type { ToastTone } from './Toast';
export { default as DataTable, sortRows } from './DataTable';
export type { Column as DataTableColumn, SortDir, SortState } from './DataTable';
export { default as Lightbox } from './Lightbox';
// UX refactor 2026-10-21 (docs/ux/UX-REFACTOR.md section 2; README-components.md)
export { PageHeader, Section, StatTile, StatRow, EmptyState, LoadingState } from './Page';
export type { PageTab, SectionStatus } from './Page';
export { default as ErrorState } from './FailState';
export { useOverlay } from './useOverlay';
// Third-party photos (no-referrer, lazy, placeholder on error)
export { default as RemoteImg } from './RemoteImg';
export { default as LangText, langPair, pickLang } from './LangText';
export type { LangPair } from './LangText';
