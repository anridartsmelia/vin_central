/**
 * The explanation layer (spec sections 5 and 6). Import from here:
 *   import { Num, InfoTip, useExplain, confidence } from '../kit/explain';
 */
export * from './types';
export {
  confidence, combine, weaker, fixed, fromAccuracy, ruleVars,
  LEVEL_WORD, LEVEL_DOTS, LEVEL_ORDER, REASON_TEXT, RULE_TEXT, COMBINED_RULE,
  SOLID_MIN_TESTS, COVERAGE_LOW, COVERAGE_HIGH, SOLID_MAX_MISS, UNTESTED_MISS,
} from './confidence';
export type { ConfidenceInput } from './confidence';
export {
  useExplain, useCardIndex, useVocabulary, useModelStatus, useTerm, useCard,
  useRegisterNumbers, useRegisterScreens, parseStack, MAX_STACK,
} from './context';
export type { ExplainApi, NumberEntry, ScreenDef, CardState } from './context';
export { default as ExplainProvider } from './ExplainProvider';
export { httpSource, pick } from './registry';
export { SCREEN_ROUTES, screenRoute, screenForPath } from './screens';
export type { ScreenTarget } from './screens';
export { default as Sheet, SheetSection } from './Sheet';
export { default as NumberSheet, NumberSheetBody, EnglishOnly } from './NumberSheet';
export { default as WhyThisNumber } from './NumberSheet';
export { default as ModelSheet } from './ModelSheet';
export { default as MethodSheet } from './ModelSheet';
export { default as TermSheet } from './TermSheet';
export { default as ScreenSheet, useScreenTitle } from './ScreenSheet';
export { default as Trail } from './Trail';
export { default as Num } from './Num';
export type { NumProps } from './Num';
export { default as InfoTip } from './InfoTip';
export { default as GlossaryTerm } from './GlossaryTerm';
export { default as MethodChip } from './MethodChip';
export { default as ConfidenceBadge, useLevelWords } from './ConfidenceBadge';
export { default as Tour } from './Tour';
export type { TourStep } from './Tour';
export { default as StartHere, COACH_KEY } from './StartHere';
export { useTip } from './Tip';
