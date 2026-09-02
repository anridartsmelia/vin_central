// Shared API types for the vin-central backend.

export type Role = 'superadmin' | 'admin' | 'expert';

export interface AuthUser {
  id: number;
  email: string;
  name: string | null;
  role: Role;
}

export interface UserRow extends AuthUser {
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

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
  fromCache?: boolean;
  outcome: { apiauctions: SourceOutcome; nhtsa: SourceOutcome };
}

// ---- myauto.ge ----
export interface MyautoListing {
  carId: string;
  vinPrefix: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  priceUsd: number | null;
  predictedPrice: number | null;
  runKm: number | null;
  engineVolume: number | null;
  hp: number | null;
  customsPassed: boolean | null;
  dealerTitle: string | null;
  orderDate: string | null;
  url: string | null;
  thumbnail?: string | null;
  photoCount?: number;
  fuelTypeId?: number | null;
  gearTypeId?: number | null;
  views?: number;
  forRent?: boolean;
}
export interface MyautoStats { stored: number; withVinPrefix: number; catalogueTotal: number | null }
export interface MyautoAnalytics {
  topMakes: { make: string; count: number; avgPrice: number }[];
  byYear: { year: number; count: number }[];
  priceBands: { band: string; count: number }[];
  deals: { carId: string; year: number|null; make: string|null; model: string|null; priceUsd: number; predictedPrice: number; url: string|null }[];
}
/** Response of POST /myauto/collect — the scrape now runs as a worker job. */
export interface CollectNewResult {
  started: boolean;
  jobId?: number;
  message?: string;
}

/** A row from the scrape-job queue (GET /workers/jobs). */
export interface WorkerJobRow {
  id: number;
  source: string;
  status: 'pending' | 'claimed' | 'running' | 'success' | 'error' | 'cancelled';
  triggerType: 'manual' | 'schedule';
  requestedBy: string | null;
  workerId: string | null;
  message: string | null;
  result: Record<string, unknown> | null;
  createdAt: string;
  finishedAt: string | null;
}

// ---- gathering status (KIR-8 canonical enum) ----
export type VinStatus = 'pending' | 'gathering' | 'ready' | 'partial' | 'error';
export interface SourceJob { source: string; status: string; attempts: number; error: string | null }
export interface MyLookup {
  vin: string;
  lookupCount: number;
  firstLookedUpAt: string;
  lastLookedUpAt: string;
  year: number | null;
  make: string | null;
  model: string | null;
  status: VinStatus;
  statusUpdatedAt: string | null;
  sources: SourceJob[];
}

/** Response from POST /collect/submit (async gathering). */
export interface SubmitResult {
  vin: string;
  accepted: boolean;
  existing: boolean;
  status: VinStatus;
  message?: string;
  queuePosition?: number;
  vehicle?: any;
  attributes?: AttributesMap;
  nhtsa?: any; apiAuctions?: any; carfax?: any; autohelperbot?: any;
  copartLots?: any[]; iaaiLots?: any[];
}
