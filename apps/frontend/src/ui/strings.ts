import { useCallback } from 'react';
import type { Lang } from '../api/types';
import { useLang } from './lang';

type Pair = readonly [en: string, ka: string];

/**
 * Interface copy outside the assessment report.
 *
 * The report already had a bilingual table; everything around it — navigation,
 * search, the vehicle drawer, empty states — was English only, which made the
 * product an English application with one Georgian screen inside it.
 *
 * Written from the reader's side of the screen: things are named for what the
 * person does with them, not for the system that produces them. "Collect all
 * sources" rather than "run collect_vin", "Nobody has checked this car yet"
 * rather than "0 runs".
 */
const S = {
  // --- navigation and shell ---
  navVehicles: ['Cars', 'ავტომობილები'],
  navMyauto: ['myauto.ge', 'myauto.ge'],
  navAdmin: ['Admin', 'ადმინი'],
  refresh: ['Refresh', 'განახლება'],
  tools: ['Tools', 'ხელსაწყოები'],
  activity: ['Activity', 'აქტივობა'],
  theme: ['Light or dark', 'ღია ან მუქი'],
  language: ['Language', 'ენა'],

  // --- the search hero ---
  heroEyebrow: ['Copart · IAAI · myauto.ge', 'Copart · IAAI · myauto.ge'],
  heroTitle: ['Look up a car', 'მოძებნე ავტომობილი'],
  heroLead: [
    'Paste a VIN. We collect everything we can find about it, so the car is ready to assess.',
    'ჩასვით VIN. ჩვენ შევაგროვებთ ყველაფერს, რაც მასზე მოიძებნება, რომ მანქანა შეფასებისთვის მზად იყოს.',
  ],
  heroPlaceholder: ['Enter VIN', 'შეიყვანეთ VIN'],
  lookUp: ['Look up', 'მოძებნა'],
  tryExample: ['Try an example', 'სცადეთ მაგალითი'],
  lookingUp: ['Looking up', 'მიმდინარეობს ძებნა'],
  queued: ['queued…', 'რიგშია…'],
  collecting: ['collecting…', 'მიმდინარეობს შეგროვება…'],
  doneReady: ['every source collected', 'ყველა წყარო შეგროვდა'],
  donePartial: ['collected, but some sources failed', 'შეგროვდა, თუმცა ზოგი წყარო ვერ მოიძებნა'],
  doneError: ['could not be collected', 'ვერ შეგროვდა'],
  alreadyOnFile: ['already on file', 'უკვე გვაქვს'],
  viewReport: ['Open car', 'გახსენი მანქანა'],
  openAnyway: ['Open anyway', 'მაინც გახსენი'],
  costHint: [
    'Collects every source. A car we have not seen before costs about $1 (CarFax).',
    'აგროვებს ყველა წყაროს. ახალი მანქანა დაახლოებით $1 ჯდება (CarFax).',
  ],
  needFullVin: ['Enter a full 17-character VIN', 'შეიყვანეთ სრული, 17-სიმბოლოიანი VIN'],

  // --- the car list ---
  yourCars: ['Your cars', 'თქვენი ავტომობილები'],
  searchCars: ['Search by VIN, make or model…', 'ძებნა VIN-ით, მარკით ან მოდელით…'],
  filterAll: ['All', 'ყველა'],
  noCarsYet: ['No cars yet', 'ჯერ არცერთი მანქანა'],
  noCarsYetBody: [
    'Look up a VIN above and it will appear here.',
    'მოძებნეთ VIN ზემოთ და ის აქ გამოჩნდება.',
  ],
  noMatches: ['Nothing matches that search', 'ძებნას არაფერი ემთხვევა'],
  // Badges sit several-to-a-row, so they stay short in both languages; the
  // filter chips below have room for the fuller wording.
  srcHistory: ['History', 'ისტორია'],
  srcSpecs: ['Specs', 'მონაცემები'],
  srcListing: ['Listing', 'განცხადება'],
  hasHistory: ['Has sale history', 'აქვს გაყიდვების ისტორია'],
  hasSpecs: ['Has specification', 'აქვს მახასიათებლები'],
  hasCarfax: ['Has CarFax', 'აქვს CarFax'],
  hasListing: ['Has listing', 'აქვს განცხადება'],
  noMatchesBody: [
    'Try a shorter search, or clear it to see every car.',
    'სცადეთ უფრო მოკლე ძებნა ან გაასუფთავეთ, რომ ყველა მანქანა ნახოთ.',
  ],

  // --- the vehicle drawer ---
  collectTitle: ['Collect data again', 'მონაცემების ხელახლა შეგროვება'],
  collectHint: [
    'Re-fetch the sources, or get a CarFax report',
    'წყაროების ხელახლა გამოთხოვა ან CarFax ანგარიშის აღება',
  ],
  historyTitle: ['What we checked, and when', 'რა შევამოწმეთ და როდის'],
  historyHint: ['Every collection run for this car', 'ამ მანქანის ყველა შემოწმება'],
  noChecks: ['Nobody has checked this car yet.', 'ამ მანქანას ჯერ არავინ შეუმოწმებია.'],
  auctionSite: ['See it on the auction site', 'ნახე აუქციონის საიტზე'],
  photos: ['Photos', 'ფოტოები'],
  noPhotos: ['No photographs collected.', 'ფოტოები არ შეგროვებულა.'],
  copyVin: ['Copy VIN', 'VIN-ის კოპირება'],
  vinCopied: ['VIN copied', 'VIN დაკოპირდა'],
} as const satisfies Record<string, Pair>;

export type UiKey = keyof typeof S;

export const tr = (key: UiKey, lang: Lang): string => S[key][lang === 'ka' ? 1 : 0];

/** `const t = useT()` then `t('lookUp')`. */
export function useT() {
  const { lang } = useLang();
  return useCallback((key: UiKey) => tr(key, lang), [lang]);
}
