/**
 * features/carmodel public surface. FROZEN (spec 11.3 WP4, 11.4): WP3 imports ONLY from here,
 * and VIN Oracle reaches it through CarAnswer, so everything listed must keep its name and
 * signature. WP4 owns the files behind it from stage B.
 *
 * Nothing exported here imports api/client at runtime (types only): data comes through the
 * CarModelSource in context (Demand Lab's own API by default) or by props.
 *
 *   ModelAnswer({ unit, year, km, onChange? })        the model-only answer (spec 4.4), no bid
 *   TimeToSellSheetBody({ unit, months?, duration?, gauge?, pricetime?, year?, km? })
 *   PriceFormulaTrail({ unit, year, km, data? })       "How the price formula built it"
 *   PressureSheetBody({ unit, data? })                 buying pressure
 *   PriceTimeSheetBody({ unit, year, km, data? })      asking more vs waiting
 *   TIME_TO_SELL, NEVER_SELLS: NumberSpec<TimeToSellData>
 *   RESALE_6M: NumberSpec<Resale6mData>;  BUYING_PRESSURE: NumberSpec<PressureData>
 *   useTimeToSell(unit, have?)  -> { data: TimeToSellData, loading, error, retry, available }
 *   CarModelSourceProvider / useCarModelSource / httpCarModelSource(apiBase)
 *   modelName(unit) -> "Toyota Camry (2012-2017)"
 */
export { default as ModelAnswer, DEFAULT_UNIT, DEFAULT_YEAR, DEFAULT_KM } from './ModelAnswer';
export type { ModelChoice } from './ModelAnswer';
export {
  TimeToSellSheetBody, PriceFormulaTrail, PressureSheetBody, PriceTimeSheetBody,
  SurvivalFigure, useTimeToSell,
} from './sheets';
export {
  TIME_TO_SELL, NEVER_SELLS, RESALE_6M, BUYING_PRESSURE,
  timeToSellMonths, timeToSellConfidence, resale6mConfidence, pressureWord, PRESSURE_HIGH, FORMULA_MONTHS,
} from './numbers';
export { CarModelSourceProvider, useCarModelSource, httpCarModelSource } from './source';
export type { CarModelSource } from './source';
export { modelName, generationLine, GENERATION_YEARS } from './generations';
export type { TimeToSellData, Resale6mData, PressureData } from './types';
