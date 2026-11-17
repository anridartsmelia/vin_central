/**
 * The data the carmodel numbers and sheet bodies read (spec 11.3 WP4, 11.4).
 *
 * The response shapes are Demand Lab's own (`api/client.ts`); they are imported as TYPES
 * only, so nothing from `api/` reaches a bundle that imports `features/carmodel` (VIN
 * Oracle, through CarAnswer). VIN Oracle's `/api/vin` carries the same shapes under
 * `forecasts.duration.data` (a Duration plus `gauge`) and `forecasts.pressure.data`.
 */
import type {
  Chain, ChainComponent, Duration, Gauge, PriceResult, PriceTime, PriceUnit, Pressure,
} from '../../api/client';
import type { CardFull } from '../../kit/explain/types';

export type { Chain, ChainComponent, Duration, Gauge, PriceResult, PriceTime, PriceUnit, Pressure };

/**
 * Data of TIME_TO_SELL and NEVER_SELLS, and the props of TimeToSellSheetBody.
 *
 * Only `unit` is required. Whatever is not passed is fetched when the sheet opens, through
 * the CarModelSource in context (Demand Lab's API by default). In the VIN answer (WP3),
 * build it with `useTimeToSell(unit, { year, km })`, so the row and its sheet show the same
 * figure.
 *
 * `months` is a fallback only, used while the curve is not loaded. The canonical "time to
 * sell" is the AVERAGE among cars that do sell (Duration.expected_months_given_sale, 2.7 for
 * the 2014 Camry), the same figure as `max_bid.months_to_sell` from /api/vinprice, so the VIN
 * page and the model page agree. The median (half sell within it; 1.8 for the same car) is
 * printed in the sheet, labelled.
 */
export interface TimeToSellData {
  unit: string;
  months?: number | null;
  duration?: Duration | null;
  gauge?: Gauge | null;
  /** Needs year and km; without them the "asking more vs waiting" section is left out. */
  pricetime?: PriceTime | null;
  year?: number | null;
  km?: number | null;
}

/** Data of RESALE_6M: one /api/price answer plus the price formula's live test block. */
export interface Resale6mData {
  unit: string;
  year: number;
  km: number;
  price: PriceResult;
  /** The live registry card `price_chain` (its accuracy block). null: could not be loaded. */
  card: CardFull | null;
  /** Sales of this model in our records (from /api/price/units), if known. */
  sales?: number | null;
}

/** Data of BUYING_PRESSURE. */
export interface PressureData {
  unit: string;
  pressure: Pressure;
}

/** The price formula's accuracy block as /api/models/price_chain serves it. */
export interface FormulaAccuracy {
  tests?: number | null;
  typical_miss_pct?: number | null;
  in_range_pct?: number | null;
  rank?: number | null;
  of?: number | null;
}
