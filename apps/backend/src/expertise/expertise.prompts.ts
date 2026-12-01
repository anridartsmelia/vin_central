import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  DAMAGE_SYSTEM,
  DOLL_CRITERIA,
  GUARANTEE_SYSTEM,
  PROMPT_VERSION,
} from '../ai/prompts';

/**
 * Prompts of the expertise app. The model answers in Georgian itself; there is no English report and no translation pass.
 *
 * The policy (guarantee rules, mileage limits, the five doll criteria) is NOT copied here: the two system prompts are the
 * platform's own (ai/prompts.ts) with one line swapped, the line that asked for English. A change to the policy there applies
 * to this app as well. If that line is ever reworded, the Georgian rule is appended instead and a warning is logged, so the
 * app keeps answering in Georgian and the drift is visible.
 */
const log = new Logger('ExpertisePrompts');

export const EXPERTISE_PROMPT_VERSION = 'ka-2';

/** Terms the model gets wrong easily. "კუკლა" is the word the desk uses for a doll car. */
const GLOSSARY = `  doll (a car that looks clean but is suspect) -> კუკლა
  guarantee -> გარანტია
  mileage, odometer reading -> გარბენი
  bumper cover -> ბამპერი (never "ღილაკი")
  fender -> ფრთა
  quarter panel -> უკანა ფრთა
  hood -> კაპოტი
  headlamp -> ფარი
  bracket -> კრონშტეინი
  clip -> კლიპსა
  panel gap -> ღრეჩო პანელებს შორის
  overspray -> ზედმეტად შეშხეფებული საღებავი
  salvage title -> სალვაჯ ტიტული
  total loss -> ტოტალური დანაკარგი`;

const GEORGIAN_RULE = `- Write every free-text field in Georgian (ქართული), for a colleague at the Tbilisi desk who knows cars
  but does not read English. Short, plain sentences; no English words where a Georgian one is used in the trade.
  Keep VINs, numbers, units, dates, makes and model names as they are. Codes and enum values stay exactly as the
  schema defines them.
  Preferred renderings:
${GLOSSARY}`;

/** Swap the "write in English" line of a platform prompt for the Georgian rule. */
export function toGeorgian(system: string, englishLine: RegExp, name: string): string {
  if (englishLine.test(system)) return system.replace(englishLine, GEORGIAN_RULE);
  log.warn(`${name}: the "write in English" line was not found; the Georgian rule is appended instead.`);
  return `${system}\n\n${GEORGIAN_RULE}`;
}

const GUARANTEE_ENGLISH = /- Write in English\.[^\n]*\n[^\n]*not mix languages here\./;
const DAMAGE_ENGLISH = /- Write in English\. A separate pass translates this report into Georgian\./;

/** The guarantee policy section of the platform prompt, for the photo pass, which may change the verdict. */
function policyOf(system: string): string {
  const i = system.indexOf('NO GUARANTEE');
  const j = system.indexOf('Rules for your output:');
  return i >= 0 && j > i ? system.slice(i, j).trim() : system;
}

const FIRST_EXTRA = `
This is the FIRST answer of the expertise app, given before the photographs are analysed. A user is waiting for
it, so it decides from the profile and the CarFax report only.
- policy_checks: return all five checks, in this order: MILEAGE, WATER_FIRE, ENGINE_TRANSMISSION,
  ROLLOVER_VANDALISM, STRIPPED. 'pass' means the rule does not reject the car, 'fail' means it does, 'unknown'
  means the data does not say. The detail names the fact (for MILEAGE: the reading and the limit that applies).
- LOOKS_RESTORED needs the photographs: return it as triggered=false, known=false, source null, with evidence
  saying the photos are still being checked.
- Each policy check names the sources it rests on (sources) and says whether they disagree (conflict), e.g. an
  auction odometer of "1 mi" against a CarFax reading of 110,000 miles.
- Each doll criterion names its main source; known=false when the data cannot tell either way.
- carfax_owners, carfax_odometer and carfax_events come from the CarFax report only; with no report, null, null
  and an empty list. Give each event a tone: bad for damage, flood, fire or a title brand; warn for minor damage
  or an odometer problem; info for everything else.
- guarantee_note and doll_note are one short sentence each, shown under the yes/no answers.
- recommendation is the overall recommendation in one or two short sentences.`;

export const FIRST_SYSTEM = toGeorgian(GUARANTEE_SYSTEM, GUARANTEE_ENGLISH, 'guarantee') + '\n' + FIRST_EXTRA;

const PHOTO_EXTRA = `
This is the PHOTO answer of the expertise app. You are also given the first answer, which was decided from the
history before the photographs were seen. Using the photographs:
- Judge the doll criterion LOOKS_RESTORED (looks_restored), and list every sign of an earlier repair in
  restoration_signs with the photo that shows it best.
- Decide final_verdict by the same guarantee policy as the first answer (below). Keep the first verdict unless
  the photographs show a reason to change it; when you change it, say why in verdict_changed_reason, otherwise
  leave that empty.
- guarantee_note, doll_note and recommendation replace the first answer's, so write them for the final verdict.
- part is the component's Georgian name as a body shop says it; part_code is the UPPER_SNAKE_CASE code.
- box: where the damage (or the repair sign) is on its photo, as fractions of the photo's width and height from
  the top-left corner (x, y, w, h). It only has to be roughly right; null when you cannot place it.

The guarantee policy:
${policyOf(GUARANTEE_SYSTEM)}`;

export const PHOTO_SYSTEM = toGeorgian(DAMAGE_SYSTEM, DAMAGE_ENGLISH, 'damage') + '\n' + PHOTO_EXTRA;

export const FIRST_TASK = 'Give the first answer for this vehicle: guarantee eligibility and the doll assessment.';
export const FIRST_TAIL = 'Answer in Georgian as instructed. All five policy checks and all five doll criteria, in order.';
export const PHOTO_TAIL =
  'Produce the photo answer in Georgian. No prices, and be explicit about what the photos do not show.';

const fingerprint = (parts: string[]) =>
  createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);

/** Fingerprint of every word these passes are given, so two checks can be shown to have been asked the same question. */
export const EXPERTISE_PROMPT_SHA = fingerprint([
  EXPERTISE_PROMPT_VERSION,
  PROMPT_VERSION,
  DOLL_CRITERIA.join(','),
  FIRST_SYSTEM,
  PHOTO_SYSTEM,
  FIRST_TASK,
  FIRST_TAIL,
  PHOTO_TAIL,
]);
