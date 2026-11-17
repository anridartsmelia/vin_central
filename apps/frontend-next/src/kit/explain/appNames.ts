/**
 * The model registry still names the old apps ('VIN Oracle', 'Demand Lab', 'vin-central') as places.
 * In the one app they are screens: the VIN tools are the Car screen, the Lab's screens need no prefix.
 * Returns the English screen word to prefix with (translate it), or null for no prefix.
 */
export function oldAppScreen(app: string | null | undefined): string | null {
  const a = String(app ?? '').trim().toLowerCase();
  if (!a || a === 'demand lab' || a === 'demand-lab' || a === 'lab') return null;
  if (a === 'vin oracle' || a === 'vin-oracle' || a === 'oracle' || a === 'vin central' || a === 'vin-central') return 'Car';
  if (a === 'monitor' || a === 'training monitor') return 'Ops';
  return app ?? null;
}
