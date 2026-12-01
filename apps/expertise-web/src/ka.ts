import { ApiError } from './api';
import type { FailReason, Fact, SourceKey, SourceView } from './types';

/**
 * Every word the app shows that is not the model's own Georgian: labels, the codes of the answer, and the values the
 * sources give in English. A value the dictionary does not know is shown as the source gave it.
 */

export const SOURCE: Record<SourceKey, { name: string; sub: string }> = {
  nhtsa: { name: 'NHTSA', sub: 'ქარხნული მონაცემები' },
  apiauctions: { name: 'API Auctions', sub: 'აუქციონის მონაცემები' },
  carfax: { name: 'CarFax', sub: 'მანქანის ისტორია' },
  autohelperbot: { name: 'AutoHelperBot', sub: 'დამატებითი აუქციონის მონაცემები' },
};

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

/** What a check of the run history did with the answer. */
export const RUN_ANSWER: Record<'new' | 'same' | 'none', string> = {
  new: 'ახალი პასუხი',
  same: 'ახალი მონაცემი არ მოვიდა · პასუხი იგივეა',
  none: 'პასუხი არ არის',
};

/** One line for a check of the run history: how it ended. */
export function runLine(r: { status: string; errorCode: string | null; answer: 'new' | 'same' | 'none' }): string {
  if (r.status === 'collecting' || r.status === 'assessing' || r.status === 'photos') return 'მიმდინარეობს';
  if (r.errorCode === 'not_found') return 'მანქანა ვერ მოიძებნა';
  if (r.errorCode === 'sources_failed') return 'წყაროები ვერ შემოწმდა · პასუხი არ არის';
  return RUN_ANSWER[r.answer];
}

/** A source's answer in one word or two, for the run history. */
export function runSourceText(key: SourceKey, o: { check: 'ok' | 'failed'; car: 'found' | 'not_found' | null; reason: FailReason | null }): string {
  if (o.check === 'failed') return `ვერ შემოწმდა (${reasonText(o.reason)})`;
  if (o.car === 'found') return 'მოიძებნა';
  return key === 'nhtsa' ? 'VIN ვერ გაიშიფრა' : 'ვერ მოიძებნა';
}

/** "01.12.2026 14:05" */
export function kaDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The line under a source that holds no facts. */
export function sourceLine(s: SourceView, answered: boolean): string | null {
  if (s.state === 'waiting') return s.key === 'carfax' ? 'ვეძებთ. ამ წყაროს ყველაზე მეტი დრო სჭირდება.' : 'ვეძებთ.';
  if (s.state === 'empty') {
    if (s.key === 'carfax') return 'CarFax-ს ამ მანქანაზე ანგარიში არ აქვს.';
    if (s.key === 'nhtsa') return 'NHTSA-მ ეს VIN კოდი ვერ გაშიფრა.';
    return 'ამ VIN კოდით მანქანა ვერ მოიძებნა.';
  }
  if (s.state === 'failed') {
    const why = reasonText(s.reason);
    return answered ? `ვერ შემოწმდა: ${why}. პასუხი მის გარეშე მომზადდა.` : `ვერ შემოწმდა: ${why}.`;
  }
  if (!s.facts.length) {
    return s.key === 'carfax' ? 'ანგარიში მიღებულია. დეტალები პასუხთან ერთად გამოჩნდება.' : 'მონაცემები მიღებულია.';
  }
  return null;
}

const FACT_LABEL: Record<string, string> = {
  make_model: 'მარკა და მოდელი',
  headline: 'ლოტი',
  year: 'გამოშვების წელი',
  body: 'ძარა',
  displacement: 'ძრავის მოცულობა',
  cylinders: 'ცილინდრები',
  engine: 'ძრავა',
  fuel: 'საწვავი',
  transmission: 'გადაცემათა კოლოფი',
  drive: 'წამყვანი',
  color: 'ფერი',
  plant_country: 'წარმოების ქვეყანა',
  auction: 'აუქციონი',
  lot: 'ლოტის ნომერი',
  odometer: 'გარბენი',
  damage_primary: 'სად არის დაზიანებული',
  damage_secondary: 'დამატებითი დაზიანება',
  title: 'საბუთის სტატუსი',
  keys: 'გასაღები',
  location: 'ადგილმდებარეობა',
  seller: 'გამყიდველი',
  sale_price: 'ბოლო გაყიდვის ფასი',
  sale_date: 'ბოლო გაყიდვის თარიღი',
  sales_count: 'აუქციონზე გატანილა',
  photos: 'ფოტოები',
  owners: 'მფლობელების რაოდენობა',
};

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
export function kaDate(v: string): string {
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) return `${m[2].padStart(2, '0')}.${m[1].padStart(2, '0')}.${m[3]}`;
  return v;
}

/** One fact as the app shows it: [label, value]. */
export function factText(f: Fact): [string, string] {
  if (f.key.startsWith('event:')) return [f.key.slice(6), f.value];
  const label = FACT_LABEL[f.key] ?? f.key;
  const v = f.value;
  switch (f.key) {
    case 'displacement':
      return [label, `${v} ლ`];
    case 'odometer':
      return [label, DIGITS.test(v) ? `${groupDigits(v)} მილი` : v.replace(/\bmi\b\.?/i, 'მილი').replace(/\bkm\b/i, 'კმ')];
    case 'sale_price':
      return [label, DIGITS.test(v.replace(/[$,.\s]/g, '')) ? `$${groupDigits(v.replace(/[$,\s]/g, '').replace(/\.\d+$/, ''))}` : v];
    case 'sale_date':
      return [label, kaDate(v)];
    case 'sales_count':
      return [label, `${v}-ჯერ`];
    case 'photos':
      return [label, `${v} ფოტო`];
    case 'make_model':
    case 'headline':
    case 'lot':
    case 'year':
    case 'cylinders':
    case 'owners':
    case 'location':
    case 'seller':
    case 'engine':
      return [label, v];
    default:
      return [label, kaValue(v)];
  }
}

/** "სედანი · 2.5 ლ · ავტომატიკა" under the car's name. */
export function vehicleLine(v: { body: string | null; displacement: string | null; transmission: string | null }): string {
  return [v.body ? kaValue(v.body) : null, v.displacement ? `${v.displacement} ლ` : null, v.transmission ? kaValue(v.transmission) : null]
    .filter(Boolean)
    .join(' · ');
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

/** "გაბზარული, საშუალო, შეცვლა" for the feedback list. */
export function findingLine(f: { damage: string; severity: string; operation: string }): string {
  return [DAMAGE_LABEL[f.damage] ?? f.damage, SEVERITY[f.severity]?.text ?? f.severity, OPERATION_LABEL[f.operation] ?? f.operation].join(', ');
}

export const GUARANTEE = { yes: 'გაიცემა', no: 'არ გაიცემა' } as const;
export const KUKLA = { no: 'არა', suspect: 'საეჭვოა' } as const;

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

/** VIN as typed: spaces removed, upper case. */
export const cleanVin = (v: string) => v.replace(/\s+/g, '').toUpperCase();
export const VIN_OK = /^[A-Z0-9]{6,17}$/;
export const VIN_HINT = 'VIN კოდი უნდა შედგებოდეს 6-17 ლათინური ასოსა და ციფრისგან.';

/** "დღეს · 14:20", "გუშინ", or "17.11" (this year) / "17.11.2025". */
export function whenText(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diff === 0) return `დღეს · ${hm}`;
  if (diff === 1) return 'გუშინ';
  const dm = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
  return d.getFullYear() === now.getFullYear() ? dm : `${dm}.${d.getFullYear()}`;
}
