import { navigate } from '../../kit/route';
import { FEATURE_ROUTES, matchPattern } from '../../shell/registry';

/**
 * vin-central opened a car in its vehicle drawer (App.tsx `setSelectedVin`). Here a car is an
 * address: the ported vehicles page when one is registered at #/vehicles/<vin>, else the
 * Lab's car answer at #/car/vin/<vin>.
 */
export function openVin(vin: string): void {
  if (!vin) return;
  const ported = FEATURE_ROUTES.some((r) => matchPattern(r.pattern, ['vehicles', vin]) != null);
  navigate(ported ? `#/vehicles/${encodeURIComponent(vin)}` : `#/car/vin/${encodeURIComponent(vin)}`);
}
