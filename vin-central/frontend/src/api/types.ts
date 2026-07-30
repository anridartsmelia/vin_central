// Shared API types for the vin-central backend.

export interface SourceFlags {
  copart: number;
  iaai: number;
  apiauctions: boolean;
  nhtsa: boolean;
  carfax: boolean;
  autohelperbot: boolean;
}

export interface VehicleListItem {
  vin: string;
  year: number | null;
  make: string | null;
  model: string | null;
  mileage: string | null;
  primaryDamage: string | null;
  marketValue: string | null;
  lastUpdated: string;
  thumbnail: string | null;
  sources: SourceFlags;
}

/** One source's value for a parameter. */
export interface AttrValue {
  value: string | null;
  unit: string | null;
  source: string;
  fieldKind: string;
  observedAt: string;
}
/** name -> list of source values (ordered by trust). */
export type AttributesMap = Record<string, AttrValue[]>;

export interface VehicleList {
  items: VehicleListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export type RunStatus = 'running' | 'success' | 'error' | 'skipped';

export interface RunRow {
  id: number;
  source: string;
  vin: string | null;
  status: RunStatus;
  message: string | null;
  details: Record<string, unknown> | null;
  startedAt: string;
  finishedAt: string | null;
}

export type SourceOutcome = 'fetched' | 'cached' | 'error';

export interface VehicleDetail {
  vehicle: any;
  attributes: AttributesMap;
  copartLots: any[];
  iaaiLots: any[];
  apiAuctions: { raw: any } | null;
  nhtsa: { raw: any } | null;
  carfax: { status: string } | null;
  autohelperbot: { raw: any } | null;
}

export interface CollectResult extends VehicleDetail {
  vin: string;
  outcome: { apiauctions: SourceOutcome; nhtsa: SourceOutcome };
}
