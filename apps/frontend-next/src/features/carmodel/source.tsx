import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { baked, getJson } from '../../kit/http';
import { activeLang } from '../../kit/i18n';
import type { Duration, Gauge, PriceResult, PriceTime, PriceUnit, Pressure } from './types';

/**
 * Where the carmodel screens get their data. Injected, like the explanation layer's
 * RegistrySource, because these components are imported by VIN Oracle through CarAnswer
 * and VIN Oracle's API (:8110) does not serve /api/duration, /api/pricetime, ...
 *
 *   Demand Lab:  nothing to mount; the default reads Demand Lab's own API.
 *   VIN Oracle:  <CarModelSourceProvider source={null}> (pass the data by props) or a
 *                source of its own.
 *
 * Every method takes an AbortSignal and goes through shared/http (15 s timeout). The
 * server writes some sentences itself, so `lang` is sent with every request that has prose.
 */
export interface CarModelSource {
  units(signal?: AbortSignal): Promise<PriceUnit[]>;
  price(q: { unit: string; year: number; km: number }, signal?: AbortSignal): Promise<PriceResult>;
  duration(unit: string, signal?: AbortSignal): Promise<Duration>;
  gauge(unit: string, signal?: AbortSignal): Promise<Gauge>;
  pressure(unit: string, signal?: AbortSignal): Promise<Pressure>;
  pricetime(q: { unit: string; year: number; km: number }, signal?: AbortSignal): Promise<PriceTime>;
}

/**
 * The published presentation copy has no API and does not bake these routes (it carries
 * the volume replays only), so it says so instead of failing with a raw 404.
 */
class NotInSavedCopy extends Error {
  constructor() { super('This needs the live API: the saved copy does not carry car prices.'); }
}

export function httpCarModelSource(apiBase = ''): CarModelSource {
  const get = <T,>(path: string, q: Record<string, string>, signal?: AbortSignal): Promise<T> => {
    if (baked()) return Promise.reject(new NotInSavedCopy());
    return getJson<T>(`${apiBase}${path}?${new URLSearchParams(q).toString()}`, { signal });
  };
  const lang = () => activeLang();
  return {
    units: (signal) => {
      if (baked()) return Promise.reject(new NotInSavedCopy());
      return getJson<PriceUnit[]>(`${apiBase}/api/price/units`, { signal });
    },
    price: ({ unit, year, km }, signal) =>
      get<PriceResult>('/api/price', { unit, year: String(year), mileage: String(km), lang: lang() }, signal),
    duration: (unit, signal) => get<Duration>('/api/duration', { unit, lang: lang() }, signal),
    gauge: (unit, signal) => get<Gauge>('/api/gauge', { unit, lang: lang() }, signal),
    pressure: (unit, signal) => get<Pressure>('/api/pressure', { unit, lang: lang() }, signal),
    pricetime: ({ unit, year, km }, signal) =>
      get<PriceTime>('/api/pricetime', { unit, year: String(year), mileage: String(km) }, signal),
  };
}

const DEFAULT = httpCarModelSource('');
const Ctx = createContext<CarModelSource | null>(DEFAULT);

/** `source={null}`: nothing is fetched; sheet bodies show only what their props carry. */
export function CarModelSourceProvider({ source, children }: {
  source: CarModelSource | null; children: ReactNode;
}) {
  return <Ctx.Provider value={source}>{children}</Ctx.Provider>;
}

export function useCarModelSource(): CarModelSource | null {
  return useContext(Ctx);
}

/** A request that cannot be made here (no source): never a silent blank. */
export class NoSource extends Error {
  constructor() { super('not available in this app'); }
}
