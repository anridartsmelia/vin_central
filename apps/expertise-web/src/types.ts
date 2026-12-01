/** What /api/expertise answers (apps/backend/src/expertise). Free text is Georgian; codes are rendered from ka.ts. */

export type CheckStatus = 'collecting' | 'assessing' | 'photos' | 'done' | 'error';
export type SourceKey = 'nhtsa' | 'apiauctions' | 'carfax' | 'autohelperbot';
export type Verdict = 'REJECTED' | 'ELIGIBLE' | 'ELIGIBLE_DOLL_RISK';

export interface Fact {
  key: string;
  value: string;
}

/** Why a source could not be checked. */
export type FailReason = 'worker_offline' | 'auth' | 'connection' | 'limit' | 'not_configured' | 'busy' | 'scrapers_off' | 'other';

export interface SourceView {
  key: SourceKey;
  /** received = car found, empty = car not found, failed = could not be checked, waiting = being asked. */
  state: 'waiting' | 'received' | 'empty' | 'failed';
  facts: Fact[];
  detail: string | null;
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
  verdict: Verdict;
  guarantee: 'yes' | 'no';
  kukla: 'no' | 'suspect';
  guaranteeNote: string;
  kuklaNote: string;
  recommendation: string;
  verdictChangedReason: string | null;
  checks: { key: string; result: 'pass' | 'fail' | 'unknown'; detail: string }[];
  dollSignals: { key: string; state: 'yes' | 'no' | 'checking'; evidence: string }[];
  dataGaps: string[];
}

export interface Finding {
  part: string;
  damage: string;
  severity: string;
  operation: string;
  evidence: string;
  photo: number | null;
}

export interface RestorationSign {
  location: string;
  sign: string;
  photo: number | null;
}

export interface WrongItem {
  key: string;
  comment: string | null;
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
  feedback: { allowed: boolean; sent: boolean; wrong: WrongItem[] };
  error: string | null;
  createdAt: string;
  firstAnswerAt: string | null;
  finishedAt: string | null;
  /** Why it stopped: not_found (the car is in no source), sources_failed (some sources could not be checked), ... */
  errorCode?: string | null;
  /** The check can be done again: some source failed or did not have the car, or there is no answer. */
  canRecheck?: boolean;
  previousId?: number | null;
  /** No new data: this check shows the answer of that earlier check. */
  answerFrom?: number | null;
  runs?: RunView[];
}

export interface HistoryItem {
  id: number;
  vin: string;
  vehicle: string | null;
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
