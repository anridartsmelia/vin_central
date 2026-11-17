/**
 * FROZEN CONTRACT (spec section 11.4): NumberSpec / TrailStep / Level and the registry
 * shapes. Stage B packages build on these; changing one needs a WP1-maint request.
 */
import type { ReactNode } from 'react';
import type { Fmt } from '../fmt';
import type { Lang, T } from '../i18n';

export type { Fmt } from '../fmt';
export type { Lang, T } from '../i18n';

/** A bilingual registry string. `ka` may be missing: pick() falls back and says so. */
export type Bi = { en: string; ka?: string };

/** One open explanation. In the URL as `?sheet=a>b>c` (max 3). */
export type SheetRef = `model:${string}` | `term:${string}` | `number:${string}` | `screen:${string}`;
export type SheetKind = 'model' | 'term' | 'number' | 'screen';

/** Confidence level (section 5.6): Solid / Rough / Guess / Not tested yet. */
export type Level = 'solid' | 'rough' | 'guess' | 'untested';

/** Why a figure has the level it has. Words for each live in shared/explain/confidence.ts. */
export type ReasonCode =
  | 'no_results'          // nothing scored at all
  | 'provisional_test'    // the test is not valid yet (auction)
  | 'miss_over_100'       // typical miss above 100%
  | 'few_tests'           // tested on fewer than SOLID_MIN_TESTS
  | 'miss_over_solid'     // typical miss above the Solid limit
  | 'range_too_narrow'    // 8-in-10 range caught fewer than the band
  | 'range_too_wide'      // 8-in-10 range caught more than the band
  | 'rough_reason'        // the deal carries a rough reason (deal.rough)
  | 'landed_placeholder'  // cost of getting it here is the 22% placeholder
  | 'no_time_to_sell'     // no time-to-sell estimate: cost of money not charged
  | 'thin_signal'         // few sales a month at this level
  | 'not_beating_naive'   // a volume method not clearly beating "repeat last month"
  | 'extrapolated'        // estimated from other models of the make
  | 'broad_basis'         // priced from the series or the make, not this model
  | 'not_in_list'         // the car is not in our model list
  | 'weakest_part';       // a combined number takes the weakest of its parts

export interface Confidence {
  level: Level;
  reasons: ReasonCode[];
  /** The printed rule for this level, in English (the badge translates it). */
  rule: string;
}

// ---- number sheets -----------------------------------------------------------------------

export interface TrailStep {
  /** English (a dictionary key) or text already translated; Trail passes it through t(). */
  label: string;
  /** Glossary id: the label renders as a GlossaryTerm. */
  term?: string;
  value: number | null;
  fmt: Fmt;
  /** '+' / '-' print before the value; '=' draws the total rule above the line. */
  sign?: '+' | '-' | '=';
  /** Shown instead of the value when it is null: never 0. e.g. "not estimated - the bid is optimistic". */
  missing?: string;
  /** A sub-line under the label, e.g. "median of 7,575 past shipments". */
  note?: string;
  /** Mark the line as a warning (the "(!)" in the trail). */
  warn?: boolean;
  /** The line's own number sheet, pushed onto the stack when tapped. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  child?: { spec: NumberSpec<any>; data: unknown };
}

/** A method mentioned in a number sheet's "Which methods" section. */
export interface MethodMention {
  /** Registry card id, e.g. 'resale.blend'. */
  id: string;
  role: 'made_by' | 'next_best' | 'other';
  /** For next_best: could the two be told apart? null = unknown. */
  toldApart?: boolean | null;
  /** This method's figure for this car, when the sheet lists what other methods said. */
  value?: number | null;
}

/**
 * What a number sheet shows, in the fixed order of section 5.3. Built on the client from
 * the payload already on screen, by the owning package's numbers.ts.
 */
export interface NumberSheetModel {
  /** 1. The number. */
  title: string;
  value: number | null;
  fmt: Fmt;
  missing?: string;
  /** The date the number is FOR (a sale date, an arrival date), ISO. */
  date?: string | null;
  confidence: Confidence;
  /** 2. What it is, for THIS car (one sentence), and why this date / horizon. */
  what: string;
  why?: string;
  /** Anything visual that belongs under "what it is" (a path chart, a range bar). */
  figure?: ReactNode;
  /** 3. How it is built. */
  trail?: TrailStep[];
  /** Editable settings shown under the trail (the bid's margin, cost of money, cushion). */
  settings?: ReactNode;
  /** 4. How sure: sentences after the badge and its reasons (ranges, test results). */
  howSure?: string[];
  /** 5. Which methods. */
  methods?: MethodMention[];
  /** 6. What data: sentences ("Company sales in Rustavi to 11 Oct 2026 . 18,001 records"). */
  data?: string[];
  /**
   * 7. When not to trust it: THIS car's live flags and rough reasons. The cards' own
   * when_not_to_trust is appended by the sheet. Never folded.
   */
  warnings?: string[];
  /** Extra sections after 7, before "Ask in plain words". */
  extra?: ReactNode;
  /** For technical readers (folded): raw codes, formulas, ids. */
  technical?: string[];
  /**
   * 8. "Ask in plain words": rendered only when /api/health reports a narrator AND this is
   * set. Resolves to the narrated text (already in the reader's language, or marked English).
   */
  ask?: () => Promise<string>;
}

export interface NumberSpec<D> {
  /** e.g. 'max_bid'. The sheet ref is `number:<id>`. */
  id: string;
  /** Glossary id for the number's name. */
  term?: string;
  /** Model card ids behind it, e.g. ['maxbid', 'deal']. */
  cards: (d: D) => string[];
  /** One sentence: "<what it is> - made by <method> - <confidence word>". */
  tip: (d: D, t: T) => string;
  sheet: (d: D, t: T) => NumberSheetModel;
  /** Optional: the level without building the whole sheet (Num's inline dots). */
  level?: (d: D) => Level;
}

// ---- registry (GET /api/models, /api/models/{id}, /api/glossary) ------------------------

export interface CardIndexEntry {
  id: string;
  approach: string;
  target: string | null;
  family: string;
  group: string;
  name: Bi;
  one_liner: Bi;
  runs_where: string;
  used_in: string[];
}

export interface ScreenInfo {
  app: string;
  tab: string;
  name: Bi;
  /** Added by WP7: the header "?" sheet text for this screen. */
  screen_guide?: Bi;
  /** WP7: new ids carry their hash route ('#/car'); old tab ids name their successor. */
  route?: string | null;
  replaced_by?: string | null;
}

export interface Vocabulary {
  families: Record<string, Bi>;
  groups: Record<string, Bi>;
  runs_where: Record<string, Bi>;
  screens: Record<string, ScreenInfo>;
  levels: Record<string, Bi>;
  /** WP7: the header "?" text per screen id (where /api/models actually serves it). */
  screen_guide?: Record<string, Bi>;
  /** WP7: reader names for the runs_where pills, and the glossary kind headings. */
  runs_where_names?: Record<string, Bi>;
  term_kinds?: Record<string, Bi>;
}

/** Per-method live status, from /api/models `models[]` (volume methods only). */
export interface ModelStatus {
  name: string;
  family: string;
  requires: string;
  registered: boolean;
  installed: boolean | null;
  has_results: boolean;
  degraded: string | null;
  card: string | null;
  title: Bi | null;
  one_liner: Bi | null;
}

export interface ModelsResponse {
  models: ModelStatus[];
  families: string[];
  cards_index: CardIndexEntry[];
  vocabulary: Vocabulary;
  /** Only with ?cards=true (and in the baked demo copy). */
  cards?: CardFull[];
}

export interface PairedCI {
  diff: number | null; lo: number | null; hi: number | null;
  n_blocks?: number | null; rel?: number | null; rel_lo?: number | null; rel_hi?: number | null;
  separated: boolean | null;
}

/** A card's live accuracy block. Fields vary by card kind; all optional except the sentence. */
export interface CardAccuracy {
  metric?: string;
  metric_name?: Bi;
  units?: string;
  lower_is_better?: boolean;
  rank?: number | null;
  of?: number | null;
  crps?: number | null;
  typical_miss?: number | null;
  median_miss?: number | null;
  average_miss?: number | null;
  bias?: number | null;
  coverage_50?: number | null;
  coverage_80?: number | null;
  coverage_90?: number | null;
  tested?: number | null;
  leader?: string | null;
  is_leader?: boolean;
  told_apart_from_leader?: boolean | null;
  vs_leader?: PairedCI | null;
  vs_baseline?: PairedCI | null;
  baseline?: string | null;
  provisional?: boolean;
  computed_at?: string | null;
  sentence?: Bi;
  source?: string;
  [k: string]: unknown;
}

export interface CardFull {
  id: string;
  approach: string;
  target: string | null;
  family: string;
  family_name: Bi;
  group: string;
  group_name: Bi;
  name: Bi;
  one_liner: Bi;
  how_it_works: Bi;
  data_used: Bi;
  logic: Bi;
  strengths: Bi;
  when_not_to_trust: Bi;
  formula: string | null;
  runs_where: string;
  runs_where_note: Bi;
  used_in: { id: string; app: string; tab: string; name: Bi }[];
  related: string[];
  glossary: string[];
  code: string[];
  /** Live blocks: absent with live=false. */
  data?: Record<string, unknown> | null;
  accuracy?: CardAccuracy | null;
  accuracy_note?: Bi | null;
  accuracy_error?: string;
  computed_at?: string;
}

export interface Term {
  id: string;
  term: Bi;
  aka: string[];
  short: Bi;
  long: Bi;
  /** WP7 adds 'number' and 'source' kinds (section 5.5). Absent = an accuracy word. */
  kind?: string;
  /** WP7: the client number ids (section 5.3) this term explains. */
  numbers?: string[];
  /** WP7: set on an alias (e.g. gpu_host -> training_computer); the Glossary page lists only null. */
  alias_of?: string | null;
}

export interface GlossaryResponse {
  terms: Term[];
  languages: string[];
  /** WP7: kind -> heading, and alias id -> canonical id. */
  kinds?: Record<string, Bi>;
  aliases?: Record<string, string>;
}

/** GET /api/health. `narrator` is added by WP7; absent means "not configured". */
export interface Health {
  ok: boolean;
  snapshot?: string;
  narrator?: { available: boolean; reason?: string | null; model?: string | null };
  baked?: boolean;
}

/** Where the explanation layer gets its registry. Injected, so VIN Oracle can use its own API. */
export interface RegistrySource {
  models(signal?: AbortSignal): Promise<ModelsResponse>;
  card(id: string, live: boolean, signal?: AbortSignal): Promise<CardFull>;
  glossary(signal?: AbortSignal): Promise<GlossaryResponse>;
  health(signal?: AbortSignal): Promise<Health>;
  /** True when answering from a baked presentation copy (no live accuracy). */
  baked(): boolean;
}

export type LangPick = { text: string; fallback: boolean; lang: Lang };
