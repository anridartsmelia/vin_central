/**
 * Copart / IAAI codes -> plain words, in both languages (spec section 8.2, "Auction values").
 *
 * The screen shows the words; the original code is kept (`original`) for the InfoTip, so
 * nothing the auction said is lost. Built from the values actually present in the vin-central
 * snapshot 2026-10-19T00-56Z on the host (24 Copart damage values, 34 IAAI primary damage
 * values, 102 Copart title codes, 4 IAAI title documents). Title codes vary by state, so
 * they are classified by keyword rather than listed one by one.
 *
 * Georgian here is a DRAFT for native review (spec D3): every `ka` below is [native].
 */

export interface Words { en: string; ka: string; original: string }

type Pair = [en: string, ka: string];

const DAMAGE: Record<string, Pair> = {
  'FRONT END': ['front', 'წინა ნაწილი'],
  'REAR END': ['rear', 'უკანა ნაწილი'],
  REAR: ['rear', 'უკანა ნაწილი'],
  SIDE: ['side', 'გვერდი'],
  'RIGHT SIDE': ['right side', 'მარჯვენა გვერდი'],
  'LEFT SIDE': ['left side', 'მარცხენა გვერდი'],
  'LEFT & RIGHT SIDE': ['both sides', 'ორივე გვერდი'],
  'LEFT FRONT': ['front left', 'წინა მარცხენა'],
  'RIGHT FRONT': ['front right', 'წინა მარჯვენა'],
  'LEFT REAR': ['rear left', 'უკანა მარცხენა'],
  'RIGHT REAR': ['rear right', 'უკანა მარჯვენა'],
  'FRONT & REAR': ['front and rear', 'წინა და უკანა'],
  'ALL OVER': ['all over', 'ყველგან'],
  'MINOR DENT/SCRATCHES': ['minor dents and scratches', 'მცირე ჩაღრმავებები და ნაკაწრები'],
  'NORMAL WEAR': ['normal wear only', 'მხოლოდ ჩვეულებრივი ცვეთა'],
  'NORMAL WEAR & TEAR': ['normal wear only', 'მხოლოდ ჩვეულებრივი ცვეთა'],
  MECHANICAL: ['mechanical', 'მექანიკური'],
  'ENGINE DAMAGE': ['engine', 'ძრავი'],
  'TRANSMISSION DAMAGE': ['gearbox', 'გადაცემათა კოლოფი'],
  ELECTRICAL: ['electrical', 'ელექტროობა'],
  SUSPENSION: ['suspension', 'სავალი ნაწილი'],
  UNDERCARRIAGE: ['underneath', 'ძირი'],
  'TOP/ROOF': ['roof', 'სახურავი'],
  ROOF: ['roof', 'სახურავი'],
  'WATER/FLOOD': ['flood', 'წყალდიდობა'],
  FLOOD: ['flood', 'წყალდიდობა'],
  'FRESH WATER': ['flood (fresh water)', 'წყალდიდობა (მტკნარი წყალი)'],
  'STORM DAMAGE': ['storm', 'ქარიშხალი'],
  HAIL: ['hail', 'სეტყვა'],
  BURN: ['fire', 'ხანძარი'],
  'BURN - ENGINE': ['fire, engine', 'ხანძარი, ძრავი'],
  'ENGINE BURN': ['fire, engine', 'ხანძარი, ძრავი'],
  'BURN - INTERIOR': ['fire, interior', 'ხანძარი, სალონი'],
  'INTERIOR BURN': ['fire, interior', 'ხანძარი, სალონი'],
  'EXTERIOR BURN': ['fire, outside', 'ხანძარი, გარედან'],
  'TOTAL BURN': ['burnt out', 'მთლიანად დამწვარი'],
  ROLLOVER: ['rolled over', 'გადაბრუნებული'],
  VANDALISM: ['vandalism', 'ვანდალიზმი'],
  VANDALIZED: ['vandalism', 'ვანდალიზმი'],
  THEFT: ['theft', 'ქურდობა'],
  STRIPPED: ['stripped of parts', 'ნაწილები მოხსნილია'],
  STRIP: ['stripped of parts', 'ნაწილები მოხსნილია'],
  'BIOHAZARD/CHEMICAL': ['biohazard', 'ბიოლოგიური საფრთხე'],
  BIOHAZARD: ['biohazard', 'ბიოლოგიური საფრთხე'],
  'FRAME DAMAGE': ['frame', 'ჩარჩო'],
  FRAME: ['frame', 'ჩარჩო'],
  'MISSING/ALTERED VIN': ['VIN missing or altered', 'VIN აკლია ან შეცვლილია'],
  'REPLACED VIN': ['VIN replaced', 'VIN შეცვლილია'],
  'PARTIAL REPAIR': ['partly repaired', 'ნაწილობრივ შეკეთებული'],
  'REJECTED REPAIR': ['repair refused', 'შეკეთებაზე უარი'],
  'DAMAGE HISTORY': ['earlier damage', 'ადრინდელი დაზიანება'],
  REPOSSESSION: ['repossessed, no damage stated', 'ჩამორთმეული, დაზიანება მითითებული არ არის'],
  UNKNOWN: ['not stated', 'მითითებული არ არის'],
};

/** The same codes with their spaces taken out ("FRONTEND", "MINORDENT/SCRATCHES"): the dealer profiles store them so. */
const DAMAGE_SQUASHED: Record<string, Pair> = Object.fromEntries(Object.entries(DAMAGE).map(([k, v]) => [k.replace(/\s+/g, ''), v]));

/** Damage code -> words. Unknown codes come back as written (lower case), never dropped. */
export function damageWords(code: string | null | undefined): Words | null {
  if (!code) return null;
  const k = code.trim().toUpperCase();
  const hit = DAMAGE[k] ?? DAMAGE_SQUASHED[k.replace(/\s+/g, '')];
  if (hit) return { en: hit[0], ka: hit[1], original: code };
  return { en: code.trim().toLowerCase(), ka: code.trim().toLowerCase(), original: code };
}

/**
 * Title document -> one of a few plain classes. Order matters: "CERT OF TITLE-SALVAGE FLOOD"
 * is a flood salvage title, not a clean one.
 */
const TITLE_RULES: [RegExp, Pair][] = [
  [/PARTS ONLY|IRREPAIRABLE|NON-REPAIRABLE|DESTRUCTION|IRRECUPERABLE|JUNK|SCRAP/,
    ['parts only: cannot be registered again', 'მხოლოდ ნაწილებად: ხელახლა რეგისტრაცია შეუძლებელია']],
  [/FLOOD|W=FLOOD/, ['salvage, flood', 'ავარიული, წყალდიდობა']],
  [/REBUILT|RECONSTR|R=RECONSTRUCTED|SLVG REBUILDABLE/,
    ['rebuilt after salvage', 'აღდგენილი ავარიის შემდეგ']],
  [/SALVAGE|SALV|SLVG|UNFIT|GRAVEMENT ACCIDENTE|> ?75% DAMAGE/,
    ['salvage', 'ავარიული (salvage)']],
  [/REPOSSESSION/, ['repossessed', 'ჩამორთმეული']],
  [/BILL OF SALE/, ['bill of sale only, no title', 'მხოლოდ ნასყიდობის ქაღალდი, ტიტულის გარეშე']],
  [/CLEAN|CLEAR|NO BRAND - FIT|CERTIFICATE OF (VEHICLE )?TITLE|CERT OF (VEH )?TITLE/,
    ['clean title', 'სუფთა ტიტული']],
];

export function titleWords(code: string | null | undefined): Words | null {
  if (!code) return null;
  const k = code.trim().toUpperCase();
  for (const [re, [en, ka]] of TITLE_RULES) if (re.test(k)) return { en, ka, original: code };
  return { en: 'other document', ka: 'სხვა დოკუმენტი', original: code };
}

const STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'Washington DC', FL: 'Florida', GA: 'Georgia (US)',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  ON: 'Ontario', QC: 'Quebec', AB: 'Alberta', BC: 'British Columbia', NS: 'Nova Scotia',
};

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

/**
 * "MD - BALTIMORE" -> "Baltimore, Maryland". Place names are proper names and stay Latin in
 * Georgian too (spec 9.2), so `ka` equals `en`; wrap them in <span lang="en"> on screen.
 */
export function locationWords(code: string | null | undefined): Words | null {
  if (!code) return null;
  const m = /^\s*([A-Z]{2})\s*-\s*(.+?)\s*$/i.exec(code);
  if (!m) return { en: titleCase(code.trim()), ka: titleCase(code.trim()), original: code };
  const state = STATES[m[1].toUpperCase()] ?? m[1].toUpperCase();
  const city = titleCase(m[2].replace(/\s*\(.*\)$/, ''));
  const s = `${city}, ${state}`;
  return { en: s, ka: s, original: code };
}

/** Where a fact came from, in words (section 8.2 "Sources"). Never the raw tag. */
export function sourceWords(source: string | null | undefined): Pair {
  switch ((source ?? '').toLowerCase()) {
    case 'copart': return ['from the Copart listing', 'Copart-ის განცხადებიდან'];
    case 'iaai': return ['from the IAAI listing', 'IAAI-ის განცხადებიდან'];
    case 'inferred': return ['filled in by us', 'ჩვენ შევავსეთ'];
    case 'user': case 'override': case 'input': return ['you entered', 'თქვენ შეიყვანეთ'];
    case 'nhtsa': return ['from the US vehicle register (NHTSA)', 'აშშ-ის სატრანსპორტო რეესტრიდან (NHTSA)'];
    case 'vin-central': case 'vincentral': return ['from our car database', 'ჩვენი მანქანების ბაზიდან'];
    case 'myauto': return ['from myauto.ge', 'myauto.ge-დან'];
    default: return [source ?? '', source ?? ''];
  }
}

/**
 * Fuel as the auction or the register writes it ("Gasoline", "GAS", "Flexible Fuel",
 * "Hybrid Engine") -> the one word our own data uses (petrol, diesel, electric, hybrid,
 * plug-in hybrid), which is a dictionary key with its Georgian. Anything else is kept as given.
 */
export function fuelKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/plug/.test(s)) return 'plug-in hybrid';
  if (/hybrid/.test(s)) return 'hybrid';
  if (/electric|^ev$|battery/.test(s)) return 'electric';
  if (/diesel/.test(s)) return 'diesel';
  if (/^(gas|gasoline|petrol|benzin|flex|flexible fuel|ffv|e85)/.test(s) || s === 'gas') return 'petrol';
  return raw.trim();
}
