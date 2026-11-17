// Vocabulary shared by every AI view: one label per verdict, one tone per
// meaning. Georgian is first-class here — the guarantee decision is read by
// the Tbilisi desk, not only by the analyst who triggered it.
//
// Two kinds of Georgian appear in the app and they come from different places.
// Everything with a fixed vocabulary — verdicts, severities, operations, damage
// types, doll criteria, and every word of interface chrome — is a static pair
// in this file: free, instant, and identical on every report. Only the model's
// own prose is translated at runtime, by the backend translation pass.
import type { AiVerdict, FeedbackDefect, FeedbackVerdict, Lang } from '../../legacy/vc/api/types';

/** [English, Georgian]. */
type Pair = readonly [string, string];

export const pick = (p: Pair, lang: Lang): string => (lang === 'ka' ? p[1] : p[0]);

export const VERDICT_EN: Record<AiVerdict, string> = {
  REJECTED: 'Guarantee refused',
  ELIGIBLE: 'Guarantee approved',
  ELIGIBLE_DOLL_RISK: 'Approved — doll risk',
};

export const VERDICT_KA: Record<AiVerdict, string> = {
  REJECTED: 'არ გაიცემა გარანტია',
  ELIGIBLE: 'გარანტია გაიცემა',
  ELIGIBLE_DOLL_RISK: 'გარანტია გაიცემა — კუკლის რისკი',
};

export const verdictLabel = (v: AiVerdict, lang: Lang): string =>
  lang === 'ka' ? VERDICT_KA[v] : VERDICT_EN[v];

/** Maps onto the app's status colors — never onto the brand color. */
export const VERDICT_TONE: Record<AiVerdict, 'good' | 'warn' | 'bad'> = {
  REJECTED: 'bad',
  ELIGIBLE: 'good',
  ELIGIBLE_DOLL_RISK: 'warn',
};

export const SEVERITY_TONE: Record<string, 'good' | 'warn' | 'bad'> = {
  minor: 'good',
  moderate: 'warn',
  severe: 'bad',
};

// --- closed vocabularies ----------------------------------------------------
// Never sent to the translator: the model picks from a fixed enum, so the
// Georgian is a lookup rather than a call, and two reports can never render the
// same enum two different ways.

const SEVERITY: Record<string, Pair> = {
  minor: ['minor', 'მცირე'],
  moderate: ['moderate', 'საშუალო'],
  severe: ['severe', 'მძიმე'],
};

const OPERATION: Record<string, Pair> = {
  repair: ['repair', 'შეკეთება'],
  replace: ['replace', 'შეცვლა'],
  blend: ['blend', 'ფერის შეხამება'],
  inspect: ['inspect', 'შემოწმება'],
};

const DAMAGE_TYPE: Record<string, Pair> = {
  CRACKED: ['Cracked', 'დაბზარული'],
  DENTED: ['Dented', 'ჩაზნექილი'],
  SCRATCHED: ['Scratched', 'ნაკაწრი'],
  TORN: ['Torn', 'გახეული'],
  MISSING: ['Missing', 'აკლია'],
  DEFORMED: ['Deformed', 'დეფორმირებული'],
  SHATTERED: ['Shattered', 'დამსხვრეული'],
  BURNED: ['Burned', 'დამწვარი'],
  CORRODED: ['Corroded', 'დაჟანგული'],
  MISALIGNED: ['Misaligned', 'არასწორად მდგარი'],
  PAINT_DAMAGE: ['Paint damage', 'საღებავის დაზიანება'],
};

/**
 * The five doll criteria. v2 makes the model return a stable key, so the label
 * is ours — which is why it can be Georgian for free, and why "criterion 4"
 * finally means the same thing on every report.
 */
const DOLL_CRITERION: Record<string, Pair> = {
  MANY_DAMAGE_EVENTS: ['Many damage events', 'მრავალი დაზიანების შემთხვევა'],
  INSURER_THEN_DEALER: ['Insurer, then dealer', 'ჯერ მზღვეველი, შემდეგ დილერი'],
  REPEAT_AUCTION_YEARS: [
    'Sold at auction in other years',
    'სხვა წლებშიც იყიდებოდა აუქციონზე',
  ],
  DEALER_NO_DAMAGE_AT_INSURANCE_AUCTION: [
    'Dealer selling, no damage noted, insurance auction',
    'დილერი ყიდის, დაზიანება არ არის მითითებული, სადაზღვევო აუქციონი',
  ],
  LOOKS_RESTORED: ['Visibly looks restored', 'ვიზუალურად აღდგენილი ჩანს'],
};

export const severityLabel = (s: string, lang: Lang) =>
  SEVERITY[s] ? pick(SEVERITY[s], lang) : s;
export const operationLabel = (o: string, lang: Lang) =>
  OPERATION[o] ? pick(OPERATION[o], lang) : o;
export const damageTypeLabel = (d: string, lang: Lang) =>
  DAMAGE_TYPE[d] ? pick(DAMAGE_TYPE[d], lang) : humanCode(d);

/**
 * A doll criterion's label. Falls back to whatever the model wrote — v1 rows
 * have no key at all, and a report from before the enum should still read.
 */
export const dollCriterionLabel = (key: string | undefined, fallback: string, lang: Lang) =>
  key && DOLL_CRITERION[key] ? pick(DOLL_CRITERION[key], lang) : fallback;

// --- interface chrome -------------------------------------------------------

const S = {
  // report structure
  reportTitle: ['Guarantee decision report', 'საგარანტიო გადაწყვეტილების ანგარიში'],
  dollConfidence: ['Doll confidence', 'კუკლის ალბათობა'],
  recommendedAction: ['Recommended action', 'რეკომენდებული ქმედება'],
  reasonCodes: ['Reason codes', 'მიზეზის კოდები'],
  dollCriteria: ['Doll criteria', 'კუკლის კრიტერიუმები'],
  criterion: ['Criterion', 'კრიტერიუმი'],
  evidence: ['Evidence', 'მტკიცებულება'],
  reasoning: ['Reasoning', 'დასაბუთება'],
  dataGaps: ['What we could not verify', 'რისი გადამოწმებაც ვერ მოხერხდა'],
  damageFindings: ['Damage findings', 'დაზიანების მიგნებები'],
  hiddenDamage: ['Hidden damage', 'ფარული დაზიანება'],
  hiddenDamageRisk: ['hidden-damage risk', 'ფარული დაზიანების რისკი'],
  part: ['Part', 'დეტალი'],
  damage: ['Damage', 'დაზიანება'],
  severity: ['Severity', 'სიმძიმე'],
  operation: ['Operation', 'ოპერაცია'],
  confidence: ['Conf.', 'სანდოობა'],
  photo: ['Photo', 'ფოტო'],
  restorationSigns: ['Signs of prior repair', 'წინა შეკეთების ნიშნები'],
  feedsDoll: ['feeds the doll assessment', 'იკვებება კუკლის შეფასებაში'],
  sign: ['Sign', 'ნიშანი'],
  location: ['Location', 'ადგილმდებარეობა'],
  note: ['Note', 'შენიშვნა'],
  impliedParts: ['Parts implied but not visible', 'ნაგულისხმევი, მაგრამ უხილავი დეტალები'],
  impliedPartsNote: [
    'Listed as parts, not prices — a derivation table turns these into line items.',
    'ჩამოთვლილია დეტალები, არა ფასები — ცალკე ცხრილი აქცევს მათ ხარჯებად.',
  ],
  photoCoverage: ['Photo coverage', 'ფოტოების დაფარვა'],
  analysed: ['analysed', 'გაანალიზდა'],
  viewsCovered: ['Views covered', 'გადაღებული რაკურსები'],
  viewsMissing: ['Views missing', 'აკლია რაკურსები'],
  audit: ['How this was produced', 'როგორ შეიქმნა ეს ანგარიში'],
  sources: ['Sources', 'წყაროები'],
  model: ['Model', 'მოდელი'],
  ruleset: ['Ruleset', 'წესების ნაკრები'],
  tokens: ['Tokens', 'ტოკენები'],
  cost: ['Cost', 'ღირებულება'],
  translation: ['Translation', 'თარგმანი'],
  requestedBy: ['Requested by', 'მოთხოვნის ავტორი'],
  finished: ['Finished', 'დასრულდა'],
  none: ['none', 'არცერთი'],
  triggeredOf: ['triggered', 'გააქტიურებული'],
  runFailed: ['The run did not finish.', 'გაშვება არ დასრულებულა.'],
  disclaimer: [
    'machine-generated from the data held on',
    'ავტომატურად შედგენილია იმ მონაცემებით, რაც არსებობდა',
  ],
  disclaimerTail: [
    'It is decision support, not the decision: a human reviewer signs off.',
    'ეს არის დამხმარე ინფორმაცია და არა თავად გადაწყვეტილება — ხელს ადამიანი აწერს.',
  ],

  // empty states — a block that renders nothing has nothing to mark as missing
  emptyReasonCodes: ['No reason codes recorded.', 'მიზეზის კოდები არ დაფიქსირებულა.'],
  emptyDollSignals: ['No doll criteria were assessed.', 'კუკლის კრიტერიუმები არ შეფასებულა.'],
  emptyDataGaps: [
    'Nothing was recorded as unverifiable.',
    'გადაუმოწმებელი არაფერი დაფიქსირებულა.',
  ],
  emptyFindings: [
    'No visible damage identified in the supplied photographs.',
    'მოწოდებულ ფოტოებზე ხილული დაზიანება არ გამოვლენილა.',
  ],
  emptyRestoration: [
    'No signs of prior repair identified.',
    'წინა შეკეთების ნიშნები არ გამოვლენილა.',
  ],
  emptyImplied: ['No implied parts listed.', 'ნაგულისხმევი დეტალები არ ჩამოთვლილა.'],
  emptyDamage: [
    'No damage assessment — there were no usable photographs.',
    'დაზიანების შეფასება არ ჩატარებულა — გამოსადეგი ფოტოები არ იყო.',
  ],
  emptyPhotos: ['No photographs were analysed.', 'ფოტოები არ გაანალიზებულა.'],

  // language + translation state
  english: ['English', 'ინგლისური'],
  georgian: ['Georgian', 'ქართული'],
  translating: ['Translating…', 'მიმდინარეობს თარგმნა…'],
  noTranslation: [
    'No Georgian translation yet — showing English.',
    'ქართული თარგმანი ჯერ არ არის — ნაჩვენებია ინგლისური.',
  ],
  partialTranslation: [
    'Only the reasoning is in Georgian on this older report — the rest is English.',
    'ამ ძველ ანგარიშში მხოლოდ დასაბუთებაა ქართულად — დანარჩენი ინგლისურია.',
  ],
  translateNow: ['Translate', 'თარგმნა'],
  retranslate: ['Re-translate', 'ხელახლა თარგმნა'],
  translationFailed: ['The translation failed.', 'თარგმნა ვერ მოხერხდა.'],
  machineTranslated: [
    'Machine translation of the English report.',
    'ინგლისური ანგარიშის მანქანური თარგმანი.',
  ],

  // review
  review: ['Review', 'შემოწმება'],
  reviewMode: ['Review mode', 'შემოწმების რეჟიმი'],
  exitReview: ['Done reviewing', 'შემოწმების დასრულება'],
  correct: ['Correct', 'სწორია'],
  incorrect: ['Incorrect', 'არასწორია'],
  missing: ['Something is missing', 'რაღაც აკლია'],
  allCorrect: ['All correct', 'ყველაფერი სწორია'],
  markThis: ['Mark this row', 'მონიშნეთ ეს სტრიქონი'],
  addComment: ['Add a comment', 'დაამატეთ კომენტარი'],
  commentPlaceholder: [
    'What is wrong, or what is missing? Georgian is fine.',
    'რა არის არასწორი ან რა აკლია? ქართულად დაწერა სავსებით საკმარისია.',
  ],
  whatKind: ['What kind of problem?', 'რა სახის პრობლემაა?'],
  save: ['Save', 'შენახვა'],
  cancel: ['Cancel', 'გაუქმება'],
  retract: ['Undo my mark', 'ჩემი შეფასების გაუქმება'],
  yourVerdict: ['Your verdict, if it differs', 'თქვენი დასკვნა, თუ განსხვავდება'],
  reviewNote: ['Overall note', 'ზოგადი შენიშვნა'],
  submitReview: ['Sign off review', 'შემოწმების დადასტურება'],
  reviewSubmitted: ['Signed off', 'დადასტურებულია'],
  reviewDraft: ['Draft', 'მიმდინარე'],
  reviewedBy: ['Reviewed by', 'შემოწმებულია'],
  noReviews: ['Nobody has reviewed this yet.', 'ჯერ არავის შეუმოწმებია.'],
  corrections: ['correction(s)', 'შესწორება'],
  affirmed: ['affirmed in bulk', 'ჯგუფურად დადასტურებული'],
  reviewIntro: [
    'Say what is right, what is wrong, and what is missing. Every mark is kept ' +
      'against this exact report and is used to improve later assessments.',
    'მიუთითეთ რა არის სწორი, რა არასწორი და რა აკლია. თითოეული შეფასება ინახება ' +
      'სწორედ ამ ანგარიშთან და გამოიყენება მომავალი ანალიზის გასაუმჯობესებლად.',
  ],
} as const satisfies Record<string, Pair>;

export type UiKey = keyof typeof S;
export const t = (key: UiKey, lang: Lang): string => pick(S[key], lang);

// --- feedback vocabulary ----------------------------------------------------

export const FEEDBACK_VERDICT: Record<FeedbackVerdict, Pair> = {
  correct: S.correct,
  incorrect: S.incorrect,
  missing: S.missing,
  retracted: ['Withdrawn', 'გაუქმებული'],
};

export const FEEDBACK_DEFECT: Record<FeedbackDefect, Pair> = {
  unsupported: ['Right answer, wrong evidence', 'დასკვნა სწორია, მტკიცებულება არა'],
  wrong_part: ['Wrong part named', 'დეტალი არასწორად არის დასახელებული'],
  wrong_severity: ['Wrong severity', 'სიმძიმე არასწორია'],
  wrong_criterion: ['Wrong criterion applied', 'არასწორი კრიტერიუმია გამოყენებული'],
  source_actually_held: ['We do hold this data', 'ეს მონაცემი ჩვენ გვაქვს'],
  hallucinated: ['Not supported by any source', 'არცერთი წყარო არ ადასტურებს'],
  too_vague: ['True but too vague to act on', 'სწორია, მაგრამ ძალიან ბუნდოვანი'],
  bad_translation: ['The Georgian is wrong', 'ქართული თარგმანი არასწორია'],
  other: ['Something else', 'სხვა რამ'],
};

/** Section titles, keyed the way the backend keys them. */
export const SECTION_TITLE: Record<string, Pair> = {
  verdict: ['Verdict', 'დასკვნა'],
  reason_codes: S.reasonCodes,
  recommended_action: S.recommendedAction,
  doll_signals: S.dollCriteria,
  reasoning: S.reasoning,
  data_gaps: S.dataGaps,
  findings: S.damageFindings,
  hidden_damage: S.hiddenDamage,
  restoration_signs: S.restorationSigns,
  implied_parts: S.impliedParts,
  coverage: S.photoCoverage,
  audit: S.audit,
};

// --- formatting -------------------------------------------------------------

/** FRONT_BUMPER_COVER -> "Front bumper cover". The raw code stays in a title. */
export const humanCode = (s: string): string => {
  const t2 = s.replace(/_/g, ' ').toLowerCase().trim();
  return t2.charAt(0).toUpperCase() + t2.slice(1);
};

export const pct = (n: number | null | undefined): string =>
  n == null ? '—' : `${Math.round(n * 100)}%`;

export const cents = (n: number | null | undefined): string =>
  n == null ? '—' : `$${(n / 100).toFixed(2)}`;

/** "7 Sep 2026, 14:09" — stable across locales, short enough for a table. */
export const stamp = (iso: string | null): string =>
  !iso
    ? '—'
    // Local date and time as digits (2026-10-21 14:05): the browser's month names were English in Georgian mode.
    : ((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)(new Date(iso));
