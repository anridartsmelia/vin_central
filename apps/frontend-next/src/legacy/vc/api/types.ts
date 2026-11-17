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

// ---- AI assessments ----
export type AiVerdict = 'REJECTED' | 'ELIGIBLE' | 'ELIGIBLE_DOLL_RISK';

export interface AiStep {
  label: string;
  detail: string;
  state: 'running' | 'done' | 'skipped';
}
export interface AiDollSignal {
  /** Stable key, v2 onwards. Older rows only carry the free-text `criterion`. */
  criterion_key?: string;
  criterion: string;
  triggered: boolean;
  evidence: string;
}
export interface AiGuarantee {
  verdict: AiVerdict;
  reason_codes: string[];
  canonical_damage: string[];
  doll_signals: AiDollSignal[];
  doll_confidence: number;
  data_gaps: string[];
  reasoning_en: string;
  /** v1 only — v2 moved Georgian to the translation pass. */
  reasoning_ka?: string;
  recommended_action: string;
}
export interface AiFinding {
  part: string;
  damage: string;
  severity: 'minor' | 'moderate' | 'severe';
  operation: 'repair' | 'replace' | 'blend' | 'inspect';
  confidence: number;
  evidence: string;
  photo_index: number;
}
export interface AiRestorationSign {
  sign: string;
  location: string;
  confidence: number;
  note: string;
}
export interface AiDamage {
  views_covered: string[];
  views_missing: string[];
  findings: AiFinding[];
  restoration_signs: AiRestorationSign[];
  implied_parts: string[];
  hidden_damage_risk: 'minor' | 'moderate' | 'severe';
  hidden_damage_note: string;
  overall_condition: string;
  assessment_note: string;
}
// ---- assessment readiness ----
export type RequiredSource = 'apiauctions' | 'nhtsa' | 'carfax' | 'autohelperbot';
/** collected = we hold data · attempted = asked, nothing there · missing = never run. */
export type SourceState = 'collected' | 'attempted' | 'missing';

export interface SourceReadiness {
  source: RequiredSource;
  label: string;
  state: SourceState;
  detail: string;
}
export interface AiReadiness {
  vin: string;
  ready: boolean;
  missing: RequiredSource[];
  degraded: RequiredSource[];
  sources: SourceReadiness[];
}

// ---- Georgian rendering ----
export type Lang = 'en' | 'ka';

export interface AiGuaranteeTranslation {
  reason_codes: string[];
  doll_signals: { criterion: string; evidence: string }[];
  data_gaps: string[];
  reasoning: string;
  recommended_action: string;
}
export interface AiDamageTranslation {
  views_covered: string[];
  views_missing: string[];
  findings: { part: string; evidence: string }[];
  restoration_signs: { sign: string; location: string; note: string }[];
  implied_parts: string[];
  hidden_damage_note: string;
  overall_condition: string;
  assessment_note: string;
}
export interface AiTranslation {
  id: number;
  assessmentId: number;
  lang: string;
  status: 'running' | 'done' | 'error';
  payload: { guarantee?: AiGuaranteeTranslation; damage?: AiDamageTranslation } | null;
  warnings: string[];
  model: string | null;
  costCents: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

// ---- reviewer feedback ----
export type FeedbackVerdict = 'correct' | 'incorrect' | 'missing' | 'retracted';
export type FeedbackDefect =
  | 'unsupported' | 'wrong_part' | 'wrong_severity' | 'wrong_criterion'
  | 'source_actually_held' | 'hallucinated' | 'too_vague'
  | 'bad_translation' | 'other';

export interface AiFeedbackMark {
  id: number;
  targetPath: string;
  sectionKey: string;
  targetKind: 'section' | 'item';
  verdict: FeedbackVerdict;
  defect: FeedbackDefect | null;
  comment: string | null;
  lang: string;
  origin: 'explicit' | 'affirmed';
  reviewerEmail: string;
  reviewerRole: string | null;
  createdAt: string;
}

export interface AiReview {
  id: number;
  assessmentId: number;
  reviewerEmail: string;
  reviewerRole: string | null;
  status: 'draft' | 'submitted';
  sectionsReviewed: string[];
  note: string | null;
  correctedVerdict: string | null;
  submittedAt: string | null;
}

export interface AiFeedbackState {
  assessmentId: number;
  marks: AiFeedbackMark[];
  mine: AiFeedbackMark[];
  reviews: AiReview[];
  myReview: AiReview | null;
  summary: {
    bySection: Record<
      string,
      { correct: number; incorrect: number; missing: number; comments: number }
    >;
    total: number;
    corrections: number;
  };
}

/** Raw counts from /ai/feedback/stats. Snake_case: these come from SQL. */
export interface AiFeedbackStats {
  bySection: { section_key: string; verdict: string; origin: string; n: number }[];
  byDefect: { defect: string; n: number }[];
  reviewers: {
    reviewer_email: string; reviewer_role: string | null;
    marks: number; incorrect: number; missing: number;
  }[];
  assessments: number;
  reviewed: number;
  submitted: number;
  explicit_marks: number;
  comments: number;
}

export interface AiMarkInput {
  targetPath: string;
  verdict: FeedbackVerdict;
  defect?: FeedbackDefect | null;
  comment?: string | null;
  lang?: Lang;
}

export interface AiAssessment {
  id: number;
  vin: string;
  status: 'running' | 'done' | 'error';
  steps: AiStep[];
  verdict: AiVerdict | null;
  reasonCodes: string[];
  dollConfidence: number | null;
  guarantee: AiGuarantee | null;
  damage: AiDamage | null;
  photoUrls: string[];
  vehicle: string | null;
  coverage: string | null;
  model: string | null;
  promptVersion: string | null;
  promptSha?: string | null;
  inputTokens: number;
  outputTokens: number;
  costCents: number;
  requestedBy: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}
