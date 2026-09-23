import type { Lang } from '../api/types';

/**
 * The trade vocabulary this application assumes you already know.
 *
 * Almost every hard word on screen is either US salvage-auction jargon
 * ("salvage title", "consignor", "secondary damage") or this platform's own
 * ("doll confidence", "reason code"). Someone who has bought cars for twenty
 * years may know the Georgian idea and not the English term, or know the term
 * and not what this app does with it.
 *
 * Each entry is a short definition, not an encyclopaedia: enough to keep
 * reading without leaving the page. Written for the person deciding whether to
 * buy the car, so each one ends where their decision begins.
 */
export interface GlossaryEntry {
  /** Heading shown at the top of the tooltip. */
  term: [en: string, ka: string];
  /** One or two sentences. */
  body: [en: string, ka: string];
}

export const GLOSSARY = {
  vin: {
    term: ['VIN', 'VIN — საიდენტიფიკაციო ნომერი'],
    body: [
      "The car's 17-character identity code, unique worldwide. Every source we check is looked up by it.",
      'ავტომობილის 17-სიმბოლოიანი უნიკალური კოდი. ყველა წყაროს სწორედ ამით ვამოწმებთ.',
    ],
  },
  vinSegments: {
    term: ['WMI · VDS · VIS', 'WMI · VDS · VIS'],
    body: [
      'The three parts of a VIN: who built it (3), what it is (6), and which individual car (8).',
      'VIN-ის სამი ნაწილი: ვინ ააწყო (3), რა არის (6) და კონკრეტულად რომელი მანქანაა (8).',
    ],
  },
  doll: {
    term: ['Doll (კუკლა)', 'კუკლა'],
    body: [
      'A car that looks clean but has been quietly rebuilt after serious damage. The whole point of the assessment is catching these before you buy.',
      'მანქანა, რომელიც სუფთად გამოიყურება, მაგრამ სინამდვილეში სერიოზული დაზიანების შემდეგ არის აღდგენილი. შეფასების მთავარი მიზანი სწორედ ამის დაჭერაა ყიდვამდე.',
    ],
  },
  dollConfidence: {
    term: ['Doll confidence', 'კუკლის ალბათობა'],
    body: [
      'How strongly the evidence points to a quietly rebuilt car. High means inspect in person before committing.',
      'რამდენად ძლიერად მიუთითებს მონაცემები ფარულად აღდგენილ მანქანაზე. მაღალი მაჩვენებელი ნიშნავს, რომ ყიდვამდე საჭიროა ადგილზე დათვალიერება.',
    ],
  },
  salvageTitle: {
    term: ['Salvage title', 'სალვაჯ ტიტული'],
    body: [
      'The insurer declared the car a write-off. It cannot legally be driven in the US until rebuilt and re-inspected.',
      'მზღვეველმა მანქანა ჩამოწერილად გამოაცხადა. აშშ-ში მასზე გადაადგილება აკრძალულია, სანამ არ აღდგება და ხელახლა არ შემოწმდება.',
    ],
  },
  rebuiltTitle: {
    term: ['Rebuilt title', 'აღდგენილი (Rebuilt) ტიტული'],
    body: [
      'A salvage car that was repaired and passed re-inspection. The damage history stays on the record permanently.',
      'სალვაჯ მანქანა, რომელიც შეკეთდა და ხელახალი შემოწმება გაიარა. დაზიანების ისტორია სამუდამოდ რჩება ჩანაწერში.',
    ],
  },
  cleanTitle: {
    term: ['Clean title', 'სუფთა ტიტული'],
    body: [
      'No insurer has ever written this car off. At a salvage auction that is worth a second look, not automatic reassurance.',
      'არცერთ მზღვეველს ეს მანქანა ჩამოწერილად არ გამოუცხადებია. სალვაჯ აუქციონზე ეს დამატებით შემოწმების საფუძველია და არა ავტომატური გარანტია.',
    ],
  },
  totalLoss: {
    term: ['Total loss', 'ტოტალური დანაკარგი'],
    body: [
      'Repairing it would have cost more than the car was worth, so the insurer paid out instead.',
      'შეკეთება მანქანის ღირებულებაზე ძვირი დაჯდებოდა, ამიტომ მზღვეველმა ანაზღაურება გასცა.',
    ],
  },
  primaryDamage: {
    term: ['Primary damage', 'ძირითადი დაზიანება'],
    body: [
      "The auction's own headline description of what is wrong. It is a rough label, not an inspection.",
      'აუქციონის საკუთარი მოკლე აღწერა იმისა, რაც დაზიანებულია. ეს არის ზოგადი მინიშნება და არა ექსპერტიზა.',
    ],
  },
  secondaryDamage: {
    term: ['Secondary damage', 'მეორეხარისხოვანი დაზიანება'],
    body: [
      'A second damage type on the same lot. Flood or fire here matters far more than the word "secondary" suggests.',
      'იმავე ლოტის მეორე ტიპის დაზიანება. თუ აქ წყალდიდობა ან ხანძარია, ეს გაცილებით მნიშვნელოვანია, ვიდრე სიტყვა „მეორეხარისხოვანი" გვაფიქრებინებს.',
    ],
  },
  odometerRollback: {
    term: ['Odometer inconsistency', 'ოდომეტრის შეუსაბამობა'],
    body: [
      'The recorded mileage went down over time, or contradicts the history. Treat the reading as unknown.',
      'დაფიქსირებული გარბენი დროთა განმავლობაში შემცირდა ან ეწინააღმდეგება ისტორიას. ჩათვალეთ, რომ რეალური გარბენი უცნობია.',
    ],
  },
  reasonCode: {
    term: ['Reason code', 'მიზეზის კოდი'],
    body: [
      'One specific fact behind the decision. Read them together — a single code rarely decides anything alone.',
      'ერთი კონკრეტული ფაქტი, რომელიც გადაწყვეტილებას საფუძვლად უდევს. წაიკითხეთ ერთად — ცალკე აღებული ერთი კოდი იშვიათად წყვეტს საქმეს.',
    ],
  },
  guarantee: {
    term: ['Purchase guarantee', 'საყიდლის გარანტია'],
    body: [
      'The promise we make the buyer about this car. Refusing one does not mean do not buy — it means do not promise.',
      'დაპირება, რომელსაც მყიდველს ამ მანქანაზე ვაძლევთ. უარი არ ნიშნავს „არ იყიდო" — ნიშნავს „არ დაჰპირდე".',
    ],
  },
  hiddenDamage: {
    term: ['Hidden damage risk', 'ფარული დაზიანების რისკი'],
    body: [
      'How likely it is that the photos are hiding worse underneath. High risk usually means structural or electrical.',
      'რამდენად სავარაუდოა, რომ ფოტოებს მიღმა უფრო მძიმე დაზიანება იმალება. მაღალი რისკი ჩვეულებრივ კონსტრუქციულ ან ელექტრო პრობლემას ნიშნავს.',
    ],
  },
  lot: {
    term: ['Lot', 'ლოტი'],
    body: [
      "The auction's number for this specific car at this specific sale.",
      'აუქციონის ნომერი კონკრეტული მანქანისთვის კონკრეტულ გაყიდვაზე.',
    ],
  },
  consignor: {
    term: ['Seller / consignor', 'გამყიდველი'],
    body: [
      'Who put the car into the auction. An insurer selling is ordinary; a dealer selling a damage-free car at a salvage auction is not.',
      'ვინ გამოიტანა მანქანა აუქციონზე. მზღვეველის გაყიდვა ჩვეულებრივია; დილერი, რომელიც უდაზიანებო მანქანას სალვაჯ აუქციონზე ყიდის — არა.',
    ],
  },
  carfax: {
    term: ['CarFax', 'CarFax'],
    body: [
      'A paid US history report: accidents, owners, service and title changes. Not every VIN has one.',
      'ფასიანი ამერიკული ისტორიის ანგარიში: ავარიები, მფლობელები, სერვისი და ტიტულის ცვლილებები. ყველა VIN-ს არ აქვს.',
    ],
  },
  dataGap: {
    term: ['Could not verify', 'ვერ გადამოწმდა'],
    body: [
      'Something the assessment needed and did not have. Read these before trusting the verdict.',
      'რაღაც, რაც შეფასებას სჭირდებოდა და არ ჰქონდა. წაიკითხეთ ეს, სანამ დასკვნას ენდობით.',
    ],
  },
} as const satisfies Record<string, GlossaryEntry>;

export type GlossaryKey = keyof typeof GLOSSARY;

export const glossary = (key: GlossaryKey, lang: Lang) => {
  const e = GLOSSARY[key];
  const i = lang === 'ka' ? 1 : 0;
  return { term: e.term[i], body: e.body[i] };
};
