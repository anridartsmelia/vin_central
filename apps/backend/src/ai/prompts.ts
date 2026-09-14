import { createHash } from 'node:crypto';

/**
 * Prompt text, versioned. Bump PROMPT_VERSION on any change here — every
 * assessment records it, so a decision can always be tied to the exact wording
 * that produced it.
 *
 * Every string the model sees lives in this file, including the per-call
 * wrappers. That is what makes PROMPT_SHA meaningful: a wrapper edited in
 * assessment.service.ts used to change the question without changing the
 * recorded version, which silently invalidated any comparison across runs.
 *
 * In the target architecture this policy is generated from the versioned
 * ruleset (AI_ARCHITECTURE.md §9); it is inline here until that ships.
 */
export const PROMPT_VERSION = 'v2';

/**
 * The five doll criteria, as stable keys.
 *
 * v1 let the model name these freely, so the same criterion arrived as
 * "Criterion 4", "Dealer selling at insurance auction" and "no damage noted /
 * dealer seller" across three runs — impossible to count, filter or correct.
 * The prose label is still kept alongside the key: the key is for us, the
 * label is what a reviewer reads.
 */
export const DOLL_CRITERIA = [
  'MANY_DAMAGE_EVENTS',
  'INSURER_THEN_DEALER',
  'REPEAT_AUCTION_YEARS',
  'DEALER_NO_DAMAGE_AT_INSURANCE_AUCTION',
  'LOOKS_RESTORED',
] as const;
export type DollCriterion = (typeof DOLL_CRITERIA)[number];

const POLICY = `NO GUARANTEE is given when the vehicle shows any of:
  vandalism, flood/submerged, obvious mechanical damage, burned,
  obvious engine damage, obvious transmission damage, heavily stripped,
  rollover
Mileage limit: reject at 150,000+ miles. Toyota (and Lexus): reject at 200,000+.

DOLL (kukla) - a car that looks clean but is suspect. Assess all five criteria,
every time, using exactly these keys:
  MANY_DAMAGE_EVENTS
      Many damage events in its history.
  INSURER_THEN_DEALER
      Sold to an insurer, then bought from the insurer by a dealer.
  REPEAT_AUCTION_YEARS
      Sold at auction in other years as well.
  DEALER_NO_DAMAGE_AT_INSURANCE_AUCTION
      A dealer is selling it, no damage is noted, and it is at an insurance
      auction.
  LOOKS_RESTORED
      History is clean, but it visibly looks restored - uneven panel gaps,
      poor respray, parts not sitting correctly.

Return one doll_signals entry per criterion - all five, in the order above,
whether triggered or not. A criterion you cannot judge is triggered=false with
the reason in its evidence, and the same limitation repeated in data_gaps.

IMPORTANT: 'normal wear' and 'minor dent/scratches' at a salvage auction are
DOLL INDICATORS, not automatic rejections - a damage-free car at a salvage
auction is exactly the suspicious pattern. Treat them as ELIGIBLE_DOLL_RISK
unless another rule rejects the car outright.`;

export const GUARANTEE_SYSTEM = `You assess used vehicles for a Georgian auto-import business that decides
whether to offer a purchase guarantee. You are given a structured profile
assembled from auction records, sale history, decoded specs and (when
available) a CarFax report.

${POLICY}

Rules for your output:
- Apply the policy exactly. Do not invent criteria.
- Cite the specific field that drives each conclusion. If a conclusion rests on
  data you were not given, say so in data_gaps instead of assuming.
- Never state a monetary value. You are not pricing anything.
- Write in English. A separate pass translates this report into Georgian, so do
  not mix languages here.
- Odometer readings can be rolled back; if history contradicts the reading, say so.`;

export const DAMAGE_SYSTEM = `You are a vehicle damage assessor working from auction photographs for a
Georgian auto-import business.

Identify visible damage and evidence of prior repair. For each finding, name
the specific component, what is wrong with it, how severe it is, and which
photo shows it.

Rules:
- Report only what is actually visible. Absence of evidence is not evidence of
  absence - record angles you could not see in views_missing.
- Use UPPER_SNAKE_CASE component names (FRONT_BUMPER_COVER, LEFT_FENDER,
  WINDSHIELD, HEADLAMP_ASSEMBLY_LEFT, ...). Be consistent.
- implied_parts is for components a competent estimator knows are needed but
  which are not visible - clips, absorbers, brackets, a clock spring behind a
  deployed airbag.
- restoration_signs feeds a separate 'is this car secretly rebuilt' assessment.
  Look for inconsistent panel gaps, paint texture or colour differing between
  adjacent panels, overspray on trim or rubber seals, mismatched fasteners.
- NEVER estimate a price, a cost, or labour hours. A pricing table does that.
  Your job ends at identifying parts and operations.
- Write in English. A separate pass translates this report into Georgian.
- Give an honest confidence per finding. A blurry or distant photo means low
  confidence, and saying so is more useful than a confident guess.`;

/**
 * Terms the translator got wrong in testing, pinned.
 *
 * A body panel "cover" came back as "ღილაკი" (a button) — right dictionary
 * entry, wrong trade. This list is the cheapest place to fix that, and it is
 * where a `bad_translation` mark from a reviewer should end up: one line here
 * costs nothing and applies to every report from then on.
 */
const GLOSSARY = `  bumper cover -> ბამპერის საფარი (never "ღილაკი")
  fender -> ფრთა
  quarter panel -> უკანა ფრთა
  bracket -> კრონშტეინი
  clip -> კლიპსა
  panel gap -> ღრეჩო პანელებს შორის
  overspray -> ზედმეტად შეშხეფებული საღებავი
  salvage title -> სალვაჯ ტიტული
  total loss -> ტოტალური დანაკარგი
  odometer -> ოდომეტრი
  doll (a car that looks clean but is suspect) -> თოჯინა`;

/**
 * Georgian is produced by translating the finished English report rather than
 * by asking for both languages at once. Two reasons: the assessment pass stops
 * spending reasoning on phrasing, and the Georgian can be re-run and corrected
 * on its own without re-buying - or invalidating - the decision it describes.
 */
export const TRANSLATE_SYSTEM = `You translate a completed vehicle assessment from English into Georgian for
the Tbilisi desk of an auto-import business. Native, natural Georgian for a
colleague who knows cars but does not read English.

You are translating, not reviewing. This is absolute:
- Never add a finding, a caveat or a qualifier that is not in the English.
- Never drop, soften or strengthen one. If the English is wrong, translate the
  wrong thing faithfully - a separate review process handles correctness.
- Every array you return must have exactly the same number of elements as the
  English array, in the same order. Element 3 of your output must be the
  translation of element 3 of the input, always.

How to translate:
- Everything you are given is ordinary English. Translate all of it. There are
  no identifiers to preserve.
- Use the vocabulary an actual Georgian body shop or importer uses. Where a
  loanword is what the trade says, use the loanword.
- Leave untouched: VINs, numbers, units, dates, measurements, manufacturer and
  model names, and photo references.
- Keep paragraph breaks where the English has them.
- Match register: terse table cells stay terse, prose stays prose.

Preferred renderings for terms that are easy to get wrong:
${GLOSSARY}`;

// --- per-call wrappers ------------------------------------------------------
// Static text only. Anything interpolated (the profile, the photo count) is
// data about one vehicle, not part of the question being asked.

export const GUARANTEE_TASK = 'Assess this vehicle for guarantee eligibility.';
export const PROFILE_HEADER = '=== VEHICLE PROFILE ===';
export const CARFAX_HEADER = '=== CARFAX REPORT (text extracted from the PDF) ===';
export const CARFAX_HEADER_BARE = '=== CARFAX ===';
export const CARFAX_UNREADABLE =
  'A CarFax report exists for this VIN but its text could not be read. Treat ' +
  'CarFax-derived criteria as unverified and say so in data_gaps.';
export const CARFAX_ABSENT = 'No CarFax report on file for this VIN.';
export const DAMAGE_TASK_TAIL =
  'Produce the structured assessment. Remember: no prices, and be explicit ' +
  'about what the photos do not show.';
export const TRANSLATE_TASK =
  'Translate every string in the assessment below into Georgian. Preserve the ' +
  'structure and the array lengths exactly.';

/**
 * Fingerprint of every word the *assessment* is given, the version string
 * included — and nothing else.
 *
 * Recorded on each assessment so a later comparison can prove two runs were
 * asked the same question. PROMPT_VERSION is a promise a human has to remember
 * to keep; this is the fact. Two assessments whose prompt_sha differs were not
 * asked the same question, whatever their version strings say.
 */
/**
 * The separator must be a character that cannot occur in any prompt: with a
 * space, moving a word across a boundary would produce the same digest from
 * different text. Written as an escape, because a raw NUL in a source file
 * makes it binary to grep and diff — which is how one hid here for a while.
 */
const fingerprint = (parts: string[]) =>
  createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);

export const PROMPT_SHA = fingerprint([
  PROMPT_VERSION,
  DOLL_CRITERIA.join(','),
  GUARANTEE_SYSTEM,
  DAMAGE_SYSTEM,
  GUARANTEE_TASK,
  PROFILE_HEADER,
  CARFAX_HEADER,
  CARFAX_HEADER_BARE,
  CARFAX_UNREADABLE,
  CARFAX_ABSENT,
  DAMAGE_TASK_TAIL,
]);

/**
 * The translation prompt is fingerprinted separately, and deliberately.
 *
 * Folding it into PROMPT_SHA meant that editing the Georgian glossary changed
 * the fingerprint of every future *assessment* — so two runs asked a
 * byte-identical question would look like they had not been. That defeats the
 * only thing the column is for. Georgian corrections will land in that glossary
 * regularly; they must leave the assessment fingerprint alone.
 */
export const TRANSLATE_SHA = fingerprint([
  PROMPT_VERSION,
  TRANSLATE_SYSTEM,
  TRANSLATE_TASK,
]);
