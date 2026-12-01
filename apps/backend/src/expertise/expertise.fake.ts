import type { FirstAnswer, PhotoAnswer } from './expertise.schemas';

/**
 * EXPERTISE_AI_FAKE=true: canned answers instead of Claude, for the flow tests and a demo without spend. The text is fixed
 * and says it is a test answer; the photo indices follow the photos the check really holds.
 */
export function fakeFirst(): FirstAnswer {
  return {
    verdict: 'ELIGIBLE',
    reason_codes: [],
    policy_checks: [
      { check: 'MILEAGE', result: 'pass', detail: 'სატესტო პასუხი: გარბენი ლიმიტში ჯდება.', sources: ['CarFax', 'API Auctions'], conflict: true },
      { check: 'WATER_FIRE', result: 'pass', detail: 'სატესტო პასუხი: წყლის ან ხანძრის კვალი არ ჩანს.', sources: ['API Auctions', 'CarFax'], conflict: false },
      { check: 'ENGINE_TRANSMISSION', result: 'pass', detail: 'სატესტო პასუხი: ძრავა და ტრანსმისია დაუზიანებელია.', sources: ['CarFax'], conflict: false },
      { check: 'ROLLOVER_VANDALISM', result: 'pass', detail: 'სატესტო პასუხი: გადაბრუნების ან ვანდალიზმის კვალი არ არის.', sources: ['API Auctions'], conflict: false },
      { check: 'STRIPPED', result: 'unknown', detail: 'სატესტო პასუხი: მონაცემები არ ამბობს.', sources: [], conflict: false },
    ],
    doll_signals: [
      { criterion_key: 'MANY_DAMAGE_EVENTS', triggered: false, known: true, source: 'CarFax', evidence: 'სატესტო პასუხი.' },
      { criterion_key: 'INSURER_THEN_DEALER', triggered: false, known: false, source: null, evidence: 'სატესტო პასუხი.' },
      { criterion_key: 'REPEAT_AUCTION_YEARS', triggered: false, known: true, source: 'API Auctions', evidence: 'სატესტო პასუხი.' },
      { criterion_key: 'DEALER_NO_DAMAGE_AT_INSURANCE_AUCTION', triggered: false, known: true, source: 'API Auctions', evidence: 'სატესტო პასუხი.' },
      { criterion_key: 'LOOKS_RESTORED', triggered: false, known: false, source: null, evidence: 'ფოტოები ჯერ მოწმდება.' },
    ],
    doll_confidence: 0.2,
    carfax_owners: 2,
    carfax_odometer: 98400,
    carfax_events: [
      { date: '03/2026', event: 'სატესტო: ავარია, წინა მხარე', tone: 'bad' },
      { date: '2019', event: 'სატესტო: მფლობელი შეიცვალა', tone: 'info' },
      { date: '2014', event: 'სატესტო: პირველი რეგისტრაცია', tone: 'info' },
    ],
    data_gaps: ['სატესტო პასუხი: გამყიდველის ტიპი მითითებული არ არის.'],
    guarantee_note: 'სატესტო პასუხი: გარანტია შეიძლება გაიცეს.',
    doll_note: 'სატესტო პასუხი: ისტორიაში კუკლას ნიშნები არ ჩანს.',
    recommendation: 'სატესტო პასუხი: ეს არ არის ნამდვილი შეფასება.',
  };
}

export function fakePhotos(photoCount: number): PhotoAnswer {
  const at = (i: number) => Math.min(i, Math.max(0, photoCount - 1));
  return {
    findings: [
      {
        part: 'წინა ბამპერი', part_code: 'FRONT_BUMPER_COVER', damage: 'CRACKED', severity: 'moderate',
        operation: 'replace', confidence: 0.8, evidence: 'სატესტო პასუხი.', photo_index: at(0),
        box: { x: 0.2, y: 0.55, w: 0.5, h: 0.3 },
      },
      {
        part: 'კაპოტი', part_code: 'HOOD', damage: 'DENTED', severity: 'minor',
        operation: 'repair', confidence: 0.6, evidence: 'სატესტო პასუხი.', photo_index: at(1), box: null,
      },
    ],
    restoration_signs: [
      {
        location: 'მარჯვენა წინა კარი', sign: 'სატესტო: საღებავის ფერი განსხვავდება', confidence: 0.5, photo_index: at(2),
        box: { x: 0.4, y: 0.3, w: 0.3, h: 0.35 },
      },
    ],
    views_missing: ['ძარის ქვედა ნაწილი'],
    looks_restored: { triggered: true, evidence: 'სატესტო პასუხი.' },
    final_verdict: 'ELIGIBLE_DOLL_RISK',
    verdict_changed_reason: 'სატესტო პასუხი: ფოტოზე ძველი შეკეთების კვალი ჩანს.',
    overall_condition: 'სატესტო პასუხი.',
    guarantee_note: 'სატესტო პასუხი: გარანტია შეიძლება გაიცეს.',
    doll_note: 'სატესტო პასუხი: ფოტოზე ძველი შეკეთების კვალი ჩანს.',
    recommendation: 'სატესტო პასუხი: ეს არ არის ნამდვილი შეფასება.',
  };
}
