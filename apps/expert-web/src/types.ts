/** What /api/expertise answers (apps/backend/src/expertise). Free text is Georgian; codes are rendered from ka.ts. */

export type CheckStatus = 'collecting' | 'assessing' | 'photos' | 'done' | 'error';
export type SourceKey = 'nhtsa' | 'apiauctions' | 'carfax' | 'autohelperbot';

/** Why a source could not be checked. */
export type FailReason = 'worker_offline' | 'auth' | 'connection' | 'limit' | 'not_configured' | 'busy' | 'scrapers_off' | 'other';

export interface SourceView {
  key: SourceKey;
  /** received = car found, empty = car not found, failed = could not be checked, waiting = being asked. */
  state: 'waiting' | 'received' | 'empty' | 'failed';
  facts: { key: string; value: string }[];
  detail: string | null;
  at: string | null;
  /** The source's two answers: did the check work, and was the car there. */
  check?: 'ok' | 'failed' | 'waiting';
  car?: 'found' | 'not_found' | null;
  reason?: FailReason | null;
  asked?: boolean;
}

/** One check of the car, for its run history. */
export interface RunView {
  id: number;
  at: string;
  by: string;
  status: CheckStatus;
  errorCode: string | null;
  sources: { key: SourceKey; check: 'ok' | 'failed'; car: 'found' | 'not_found' | null; reason: FailReason | null; asked: boolean }[];
  answer: 'new' | 'same' | 'none';
}

export interface AnswerView {
  final: boolean;
  verdict: 'REJECTED' | 'ELIGIBLE' | 'ELIGIBLE_DOLL_RISK';
  guarantee: 'yes' | 'no';
  kukla: 'no' | 'suspect';
  guaranteeNote: string;
  kuklaNote: string;
  recommendation: string;
  verdictChangedReason: string | null;
  checks: { key: string; result: 'pass' | 'fail' | 'unknown'; detail: string; sources: string[]; conflict: boolean }[];
  dollSignals: { key: string; state: 'yes' | 'no' | 'checking'; evidence: string; known: boolean; source: string | null }[];
  dataGaps: string[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Finding {
  part: string;
  damage: string;
  severity: string;
  operation: string;
  evidence: string;
  photo: number | null;
  box: Box | null;
}

export interface RestorationSign {
  location: string;
  sign: string;
  photo: number | null;
  box: Box | null;
}

export interface FactRow {
  key: string;
  value: string;
  source: string;
  agreement: 'all' | 'one' | 'conflict';
  sources: string[];
  others: { source: string; value: string }[];
}

export interface FactGroup {
  key: 'auction' | 'factory' | 'history';
  rows: FactRow[];
}

export interface CheckView {
  id: number;
  vin: string;
  status: CheckStatus;
  vehicle: { title: string | null; body: string | null; displacement: string | null; transmission: string | null };
  sources: SourceView[];
  answer: AnswerView | null;
  photos: { urls: string[]; state: 'waiting' | 'checking' | 'done' | 'none'; note: string | null };
  damage: { findings: Finding[]; restorationSigns: RestorationSign[]; viewsMissing: string[]; overall: string } | null;
  error: string | null;
  errorCode: string | null;
  createdAt: string;
  firstAnswerAt: string | null;
  finishedAt: string | null;
  facts: FactGroup[];
  timeline: { owners: number | null; events: { date: string; event: string; tone: 'bad' | 'warn' | 'info' }[] } | null;
  thumb: string | null;
  missingSources: SourceKey[];
  canRecheck: boolean;
  previousId: number | null;
  /** No new data: this check shows the answer of that earlier check. */
  answerFrom?: number | null;
  runs?: RunView[];
}

export interface HistoryItem {
  id: number;
  vin: string;
  vehicle: string | null;
  thumb: string | null;
  status: CheckStatus;
  errorCode?: string | null;
  guarantee: 'yes' | 'no' | null;
  kukla: 'no' | 'suspect' | null;
  feedbackSent: boolean;
  lastAt: string;
}

export interface Me {
  id: number;
  email: string;
  role: string;
  name?: string | null;
}
