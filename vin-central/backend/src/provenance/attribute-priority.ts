import { FieldKind } from '../entities/vehicle-attribute.entity';

/**
 * Source trust order per field kind. When several sources report the same
 * parameter, the canonical profile value is taken from the earliest source in
 * the relevant list. Lower index = higher trust.
 */
export const PRIORITY: Record<FieldKind, string[]> = {
  specs: ['nhtsa', 'apiauctions', 'copart', 'iaai', 'autohelperbot', 'autoastat', 'autocheck'],
  market: ['apiauctions', 'copart', 'iaai', 'autohelperbot', 'autoastat', 'autocheck'],
  history: ['carfax', 'autocheck'],
  other: ['nhtsa', 'apiauctions', 'copart', 'iaai', 'autohelperbot', 'carfax'],
};

/** Which canonical attribute name maps to which Vehicle headline column. */
export const CANONICAL_FIELDS: {
  attr: string;
  column: 'year' | 'make' | 'model' | 'mileage' | 'primaryDamage' | 'marketValue';
  kind: FieldKind;
}[] = [
  { attr: 'year', column: 'year', kind: 'specs' },
  { attr: 'make', column: 'make', kind: 'specs' },
  { attr: 'model', column: 'model', kind: 'specs' },
  { attr: 'mileage', column: 'mileage', kind: 'market' },
  { attr: 'primary_damage', column: 'primaryDamage', kind: 'market' },
  { attr: 'market_value', column: 'marketValue', kind: 'market' },
];

/** Rank of a source within a field kind (lower = more trusted; unknown = last). */
export function sourceRank(kind: FieldKind, source: string): number {
  const list = PRIORITY[kind] ?? PRIORITY.other;
  const i = list.indexOf(source);
  return i === -1 ? 999 : i;
}
