import { ApiError } from './api';
import type { FailReason, SourceKey } from './types';

/**
 * Every word the app shows that is not the model's own Georgian: labels, the codes of the answer, and the values the
 * sources give in English (a value the dictionary does not know is shown as the source gave it).
 */

/** The four sources a check collects, in the design's order. */
export const SOURCE: Record<SourceKey, { name: string; sub: string }> = {
  nhtsa: { name: 'NHTSA', sub: 'ქარხნული მონაცემები' },
  apiauctions: { name: 'API Auctions', sub: 'აუქციონის მონაცემები' },
  carfax: { name: 'CarFax', sub: 'მანქანის ისტორია' },
  autohelperbot: { name: 'AutoHelperBot', sub: 'დამატებითი აუქციონის მონაცემები' },
};
export const SOURCE_ORDER: SourceKey[] = ['nhtsa', 'apiauctions', 'carfax', 'autohelperbot'];

/** Any source name the backend uses (provenance keys, the AI's evidence names) as the app shows it. */
export function sourceName(s: string): string {
  const k = s.toLowerCase().replace(/\s+/g, '');
  const names: Record<string, string> = {
    nhtsa: 'NHTSA', apiauctions: 'API Auctions', carfax: 'CarFax', autohelperbot: 'AutoHelperBot',
    copart: 'Copart', iaai: 'IAAI', photos: 'ფოტო',
  };
  return names[k] ?? s;
}

/** Values as sources write them (upper-cased, punctuation-free key) → Georgian. */
const VALUE: Record<string, string> = {
  // damage
  'FRONT END': 'წინა მხარე',
  'REAR END': 'უკანა მხარე',
  SIDE: 'გვერდი',
  'LEFT SIDE': 'მარცხენა გვერდი',
  'RIGHT SIDE': 'მარჯვენა გვერდი',
  'ALL OVER': 'ყველგან',
  HAIL: 'სეტყვა',
  'WATER FLOOD': 'წყალი / წყალდიდობა',
  FLOOD: 'წყალდიდობა',
  BURN: 'დამწვარი',
  'BURN ENGINE': 'დამწვარი ძრავა',
  'BURN INTERIOR': 'დამწვარი სალონი',
  MECHANICAL: 'მექანიკური დაზიანება',
  'MINOR DENT SCRATCHES': 'მცირე ჩაზნექილობა და ნაკაწრები',
  'NORMAL WEAR': 'ჩვეულებრივი ცვეთა',
  ROLLOVER: 'გადაბრუნება',
  VANDALISM: 'ვანდალიზმი',
  UNDERCARRIAGE: 'ძარის ქვედა ნაწილი',
  'TOP ROOF': 'სახურავი',
  STRIPPED: 'დაშლილი',
  ELECTRICAL: 'ელექტრობა',
  'FRAME DAMAGE': 'ჩარჩოს დაზიანება',
  'DAMAGE HISTORY': 'დაზიანების ისტორია',
  'BIOHAZARD CHEMICAL': 'ქიმიური დაბინძურება',
  'REPLACED VIN': 'შეცვლილი VIN',
  'MISSING ALTERED VIN': 'დაკარგული ან შეცვლილი VIN',
  UNKNOWN: 'უცნობი',
  NONE: 'არ არის',
  // body
  'SEDAN SALOON': 'სედანი',
  SEDAN: 'სედანი',
  'SPORT UTILITY VEHICLE SUV MULTI PURPOSE VEHICLE MPV': 'ჯიპი (SUV)',
  'SPORT UTILITY VEHICLE SUV MULTIPURPOSE VEHICLE MPV': 'ჯიპი (SUV)',
  SUV: 'ჯიპი (SUV)',
  'CROSSOVER UTILITY VEHICLE CUV': 'კროსოვერი',
  'HATCHBACK LIFTBACK NOTCHBACK': 'ჰეჩბეკი',
  HATCHBACK: 'ჰეჩბეკი',
  COUPE: 'კუპე',
  'CONVERTIBLE CABRIOLET': 'კაბრიოლეტი',
  CONVERTIBLE: 'კაბრიოლეტი',
  PICKUP: 'პიკაპი',
  MINIVAN: 'მინივენი',
  WAGON: 'უნივერსალი',
  'SPORT UTILITY': 'ჯიპი (SUV)',
  // fuel
  GASOLINE: 'ბენზინი',
  GAS: 'ბენზინი',
  DIESEL: 'დიზელი',
  ELECTRIC: 'ელექტრო',
  HYBRID: 'ჰიბრიდი',
  'HYBRID ENGINE': 'ჰიბრიდი',
  'FLEXIBLE FUEL VEHICLE FFV': 'ბენზინი / ეთანოლი (FFV)',
  'FLEXIBLE FUEL': 'ბენზინი / ეთანოლი',
  // transmission
  AUTOMATIC: 'ავტომატიკა',
  'MANUAL STANDARD': 'მექანიკა',
  MANUAL: 'მექანიკა',
  'CONTINUOUSLY VARIABLE TRANSMISSION CVT': 'ვარიატორი (CVT)',
  CVT: 'ვარიატორი (CVT)',
  'DUAL CLUTCH TRANSMISSION DCT': 'ორკლაჩიანი (DCT)',
  // drive
  'FWD FRONT WHEEL DRIVE': 'წინა წამყვანი',
  'FRONT WHEEL DRIVE': 'წინა წამყვანი',
  FWD: 'წინა წამყვანი',
  'RWD REAR WHEEL DRIVE': 'უკანა წამყვანი',
  'REAR WHEEL DRIVE': 'უკანა წამყვანი',
  RWD: 'უკანა წამყვანი',
  'AWD ALL WHEEL DRIVE': 'სრული წამყვანი (AWD)',
  'ALL WHEEL DRIVE': 'სრული წამყვანი (AWD)',
  AWD: 'სრული წამყვანი (AWD)',
  '4WD 4 WHEEL DRIVE 4X4': 'სრული წამყვანი (4x4)',
  '4X4 W REAR WHEEL DRV': 'სრული წამყვანი (4x4)',
  '4WD': 'სრული წამყვანი (4x4)',
  // title documents (anything longer is matched by keyword in kaValue)
  SALVAGE: 'Salvage',
  CLEAN: 'სუფთა',
  // keys
  YES: 'არის',
  NO: 'არ არის',
  TRUE: 'არის',
  FALSE: 'არ არის',
  // colours
  BLACK: 'შავი',
  WHITE: 'თეთრი',
  SILVER: 'ვერცხლისფერი',
  GRAY: 'ნაცრისფერი',
  GREY: 'ნაცრისფერი',
  BLUE: 'ლურჯი',
  RED: 'წითელი',
  GREEN: 'მწვანე',
  BROWN: 'ყავისფერი',
  BEIGE: 'ჩალისფერი',
  GOLD: 'ოქროსფერი',
  YELLOW: 'ყვითელი',
  ORANGE: 'ნარინჯისფერი',
  // countries
  'UNITED STATES USA': 'აშშ',
  JAPAN: 'იაპონია',
  'KOREA SOUTH': 'სამხრეთ კორეა',
  'REPUBLIC OF KOREA SOUTH': 'სამხრეთ კორეა',
  GERMANY: 'გერმანია',
  CANADA: 'კანადა',
  MEXICO: 'მექსიკა',
};

const norm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** A source's value in Georgian when the dictionary knows it; title documents by keyword; otherwise as given. */
export function kaValue(v: string): string {
  const k = norm(v);
  if (VALUE[k]) return VALUE[k];
  // a title document: the keyword in front, unless the value already starts with it ("Salvage (Alabama)" stays as it is)
  if (/\bSALVAGE\b/.test(k)) return /^salvage\b/i.test(v.trim()) ? v : `Salvage (${v})`;
  if (/\bCLEAN\b/.test(k)) return /^clean\b/i.test(v.trim()) ? v.trim().replace(/^clean\b/i, 'სუფთა') : `სუფთა (${v})`;
  if (/\bREBUILT\b|\bRECONSTRUCTED\b/.test(k)) return `აღდგენილი (${v})`;
  if (/CERTIFICATE OF DESTRUCTION|\bNON REPAIRABLE\b|\bJUNK\b/.test(k)) return `ნაწილებად (${v})`;
  return v;
}

const DIGITS = /^\d+$/;

/** "98400" → "98 400". */
export function groupDigits(n: string | number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** "2026-07-20", "2026-07-20T00:00:00Z", "07/20/2026" → "20.07.2026"; anything else as given. */
/** "2026-07-20", "2026-07-20T00:00:00Z", "07/20/2026" → "20.07.2026"; anything else as given. */
export function kaDate(v: string): string {
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) return `${m[2].padStart(2, '0')}.${m[1].padStart(2, '0')}.${m[3]}`;
  return v;
}

// ------------------------------------------------------------------------------------------------ the answer

export const CHECK_LABEL: Record<string, string> = {
  MILEAGE: 'გარბენი',
  WATER_FIRE: 'წყალი ან ხანძარი',
  ENGINE_TRANSMISSION: 'ძრავა და ტრანსმისია',
  ROLLOVER_VANDALISM: 'გადაბრუნება ან ვანდალიზმი',
  STRIPPED: 'მოხსნილი ნაწილები',
};

export const DOLL_LABEL: Record<string, string> = {
  MANY_DAMAGE_EVENTS: 'ისტორიაში ბევრი დაზიანებაა',
  INSURER_THEN_DEALER: 'დამზღვევმა გაყიდა და დილერმა იყიდა',
  REPEAT_AUCTION_YEARS: 'აუქციონზე სხვა წლებშიც იყო',
  DEALER_NO_DAMAGE_AT_INSURANCE_AUCTION: 'დილერი ყიდის და დაზიანება არ წერია',
  LOOKS_RESTORED: 'ფოტოზე აღდგენილი ჩანს',
};

export const DAMAGE_LABEL: Record<string, string> = {
  CRACKED: 'გაბზარული',
  DENTED: 'ჩაზნექილი',
  SCRATCHED: 'გაკაწრული',
  TORN: 'გახეული',
  MISSING: 'აკლია',
  DEFORMED: 'დეფორმირებული',
  SHATTERED: 'დამსხვრეული',
  BURNED: 'დამწვარი',
  CORRODED: 'დაჟანგული',
  MISALIGNED: 'ადგილზე არ ზის',
  PAINT_DAMAGE: 'საღებავი დაზიანებულია',
};

export const SEVERITY: Record<string, { text: string; tone: 'muted' | 'warn' | 'bad' }> = {
  minor: { text: 'მსუბუქი', tone: 'muted' },
  moderate: { text: 'საშუალო', tone: 'warn' },
  severe: { text: 'მძიმე', tone: 'bad' },
};

export const OPERATION_LABEL: Record<string, string> = {
  repair: 'შეკეთება',
  replace: 'შეცვლა',
  blend: 'შეღებვა',
  inspect: 'ადგილზე შემოწმება',
};

/** "გაბზარული, საშუალო, შეცვლა": a damage in one line. */
export function findingLine(f: { damage: string; severity: string; operation: string }): string {
  return [DAMAGE_LABEL[f.damage] ?? f.damage, SEVERITY[f.severity]?.text ?? f.severity, OPERATION_LABEL[f.operation] ?? f.operation].join(', ');
}

export const GUARANTEE = { yes: 'გაიცემა', no: 'არ გაიცემა' } as const;
export const KUKLA = { no: 'არა', suspect: 'საეჭვოა' } as const;

// ------------------------------------------------------------------------------------------------ the facts table

export const FACT_GROUP: Record<string, string> = {
  auction: 'აუქციონის მონაცემები',
  factory: 'ქარხნული მონაცემები',
  history: 'მანქანის ისტორია',
};

const FACT_LABEL: Record<string, string> = {
  auction: 'აუქციონი',
  lot: 'ლოტის ნომერი',
  mileage: 'გარბენი',
  primary_damage: 'ძირითადი დაზიანება',
  secondary_damage: 'დამატებითი დაზიანება',
  title: 'საბუთის სტატუსი',
  location: 'ადგილმდებარეობა',
  sale_date: 'ბოლო გაყიდვის თარიღი',
  market_value: 'საბაზრო ღირებულება',
  photos: 'ფოტოები',
  make_model: 'მარკა და მოდელი',
  year: 'გამოშვების წელი',
  body: 'ძარა',
  displacement: 'ძრავის მოცულობა',
  fuel: 'საწვავი',
  drive: 'წამყვანი',
  transmission: 'გადაცემათა კოლოფი',
  color: 'ფერი',
  plant_country: 'წარმოების ქვეყანა',
  owners: 'მფლობელების რაოდენობა',
};
export const factLabel = (k: string) => FACT_LABEL[k] ?? k;

/** A fact's value as the app shows it: units, money, dates and the dictionary. */
export function factValue(key: string, v: string): string {
  switch (key) {
    case 'mileage':
      return DIGITS.test(v) ? `${groupDigits(v)} მილი` : v.replace(/\bmi\b\.?/i, 'მილი').replace(/\bkm\b/i, 'კმ');
    case 'market_value': {
      const n = v.replace(/[$,\s]/g, '').replace(/\.\d+$/, '');
      return DIGITS.test(n) ? `$${groupDigits(n)}` : v;
    }
    case 'sale_date':
      return kaDate(v);
    case 'displacement':
      return /^\d+(\.\d+)?$/.test(v) ? `${Number(v).toFixed(1)} ლ` : v;
    case 'photos':
      return `${v} ფოტო`;
    case 'lot':
    case 'year':
    case 'owners':
    case 'make_model':
    case 'location':
      return v;
    default:
      return kaValue(v);
  }
}

export const AGREEMENT: Record<string, string> = {
  all: 'ემთხვევა',
  one: 'ერთი წყარო',
  conflict: 'არ ემთხვევა',
};

/** "სედანი · 2.5 ლ · ავტომატიკა" under the car's name. */
export function vehicleLine(v: { body: string | null; displacement: string | null; transmission: string | null }): string {
  return [v.body ? kaValue(v.body) : null, v.displacement ? `${v.displacement} ლ` : null, v.transmission ? kaValue(v.transmission) : null]
    .filter(Boolean)
    .join(' · ');
}

/** Two letters for a car without a photo: the make of "2014 NISSAN Altima" -> "NI". */
export function thumbLetters(title: string | null, vin: string): string {
  const make = (title ?? '').split(/\s+/).find((w) => /^[A-Za-z]{2,}/.test(w));
  return (make ?? vin).slice(0, 2).toUpperCase();
}

// ------------------------------------------------------------------------------------------------ VIN

/** As typed: letters and digits only, upper case, at most 17. */
export const cleanVin = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 17);

/** null when the VIN is right; otherwise the sentence to show. A VIN is 17 letters and digits, never I, O or Q. */
export function vinProblem(v: string): string | null {
  if (/[IOQ]/.test(v)) return 'VIN კოდში არ არის ასოები I, O და Q';
  if (v.length !== 17) return `VIN კოდი 17 სიმბოლოა — შეყვანილია ${v.length}`;
  return null;
}

// ------------------------------------------------------------------------------------------------ source answers

/** Why a source could not be checked, as the user reads it. */
export const REASON: Record<FailReason, string> = {
  worker_offline: 'სკრეიპერი იმ დროს ჩართული არ იყო',
  auth: 'წყარომ ავტორიზაცია არ მიიღო',
  connection: 'წყაროსთან კავშირი ვერ დამყარდა',
  limit: 'ლიმიტი ამოიწურა',
  not_configured: 'წყარო ამ სერვერზე არ არის მოწყობილი',
  busy: 'წყარო სხვა შემოწმებით იყო დაკავებული',
  scrapers_off: 'ამ სერვერზე სკრეიპერები გამორთულია',
  other: 'წყარომ შეცდომა დააბრუნა',
};

export const reasonText = (r: FailReason | null | undefined) => REASON[r ?? 'other'] ?? REASON.other;

/** The answer of one source in a few words: found, not found (NHTSA: the VIN did not decode), or could not be checked. */
export function sourceResult(s: { state: string; key?: string; reason?: FailReason | null }): string {
  if (s.state === 'received') return 'მანქანა მოიძებნა';
  if (s.state === 'empty') return s.key === 'nhtsa' ? 'VIN ვერ გაიშიფრა' : 'მანქანა ვერ მოიძებნა';
  if (s.state === 'failed') return 'ვერ შემოწმდა';
  return 'მოწმდება';
}

/** What a check of the run history did with the answer. */
export const RUN_ANSWER: Record<'new' | 'same' | 'none', string> = {
  new: 'ახალი პასუხი',
  same: 'ახალი მონაცემი არ მოვიდა · პასუხი იგივეა',
  none: 'პასუხი არ არის',
};

/** One line for a check of the run history: how it ended. */
export function runLine(r: { status: string; errorCode: string | null; answer: 'new' | 'same' | 'none' }): string {
  if (r.status === 'collecting' || r.status === 'assessing' || r.status === 'photos') return 'მოწმდება';
  if (r.errorCode === 'not_found') return 'მანქანა ვერ მოიძებნა';
  if (r.errorCode === 'sources_failed') return 'წყაროები ვერ შემოწმდა · პასუხი არ არის';
  return RUN_ANSWER[r.answer];
}

/** "01.12.2026 14:05" */
export function kaDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ------------------------------------------------------------------------------------------------ errors and time

/** The sentence for a failed call. The server's own message is English and never shown. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return 'სერვერთან კავშირი ვერ დამყარდა. შეამოწმეთ ინტერნეტი და სცადეთ თავიდან.';
    if (e.code === 'invalid_credentials') return 'ელფოსტა ან პაროლი არასწორია.';
    if (e.code === 'account_disabled') return 'ეს ანგარიში გათიშულია. მიმართეთ ადმინისტრატორს.';
    if (e.code === 'login_throttled' || e.status === 429) return 'ძალიან ბევრი მცდელობა. სცადეთ ცოტა ხანში.';
    if (e.status === 401) return 'სესია დასრულდა. შედით თავიდან.';
    if (e.status === 403) return 'ამის უფლება არ გაქვთ.';
    if (e.status === 404) return 'ეს შემოწმება ვერ მოიძებნა.';
    if (e.status === 400 || e.status === 422) return 'მოთხოვნა არასწორია. შეამოწმეთ შეყვანილი მონაცემები.';
  }
  return 'სერვერმა შეცდომა დააბრუნა. სცადეთ თავიდან.';
}

/** "ახლა", "3 წუთის წინ", "2 საათის წინ", "გუშინ", else the date "17.11.2026". */
export function agoText(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const min = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (min < 1) return 'ახლა';
  if (min < 60) return `${min} წუთის წინ`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} საათის წინ`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  if (Math.round((day(now) - day(d)) / 86_400_000) === 1) return 'გუშინ';
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}
