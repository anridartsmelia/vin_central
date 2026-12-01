import { z } from 'zod';
import { DOLL_CRITERIA } from '../ai/prompts';
import { DAMAGE_TYPES, OPERATIONS, SEVERITIES, VERDICTS } from '../ai/schemas';

/**
 * What the two passes of the expertise app return. Free text is Georgian (the model writes it); codes, enums, numbers and
 * photo indices are language-free and the app renders them from its own Georgian dictionary.
 */

export const POLICY_CHECKS = [
  'MILEAGE',
  'WATER_FIRE',
  'ENGINE_TRANSMISSION',
  'ROLLOVER_VANDALISM',
  'STRIPPED',
] as const;
export type PolicyCheck = (typeof POLICY_CHECKS)[number];

/** Where a conclusion comes from, as the redesigned app labels it. */
export const EVIDENCE_SOURCES = ['CarFax', 'NHTSA', 'API Auctions', 'AutoHelperBot', 'Copart', 'IAAI'] as const;
const sourcesField = z
  .array(z.enum(EVIDENCE_SOURCES))
  .describe('The sources the conclusion rests on, most important first');

/** A damage's place on its photo, as fractions of the photo (0..1 from the top-left corner). Approximate. */
const boxField = z
  .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1) })
  .nullable()
  .describe('Approximate box around it on that photo, fractions of width and height; null when it cannot be placed');

const ka = (what: string) => `Georgian: ${what}`;

export const FirstAnswerSchema = z.object({
  verdict: z.enum(VERDICTS),
  reason_codes: z
    .array(z.string())
    .describe('Machine-readable codes in English UPPER_SNAKE_CASE, e.g. FLOOD_DAMAGE, HIGH_MILEAGE'),
  policy_checks: z
    .array(
      z.object({
        check: z.enum(POLICY_CHECKS),
        result: z.enum(['pass', 'fail', 'unknown']),
        detail: z.string().describe(ka('one short sentence with the fact behind the result')),
        sources: sourcesField,
        conflict: z.boolean().describe('True when the sources disagree on the fact this check rests on'),
      }),
    )
    .describe('All five checks, in the order given in the instructions'),
  doll_signals: z
    .array(
      z.object({
        criterion_key: z.enum(DOLL_CRITERIA),
        triggered: z.boolean(),
        known: z.boolean().describe('False when the data cannot tell either way (then triggered is false)'),
        source: z.enum(EVIDENCE_SOURCES).nullable().describe('The main source of this judgement; null when none'),
        evidence: z.string().describe(ka('the data behind this, or why it cannot be judged yet')),
      }),
    )
    .describe('All five criteria, in the order of the policy'),
  doll_confidence: z.number().min(0).max(1),
  carfax_owners: z.number().int().nullable().describe('Number of owners per the CarFax report; null when unknown'),
  carfax_odometer: z.number().int().nullable().describe('The latest odometer reading in the CarFax report, in miles; null when none'),
  carfax_events: z
    .array(
      z.object({
        date: z.string().describe('As the report gives it, e.g. 03/2026 or 2019'),
        event: z.string().describe(ka('what happened, a few words')),
        tone: z.enum(['bad', 'warn', 'info']).describe('bad: damage, flood, fire, title brand; warn: minor damage, odometer issue; info: ownership, service, registration'),
      }),
    )
    .describe('Up to 12 of the most important CarFax events, newest first'),
  data_gaps: z.array(z.string().describe(ka('what was missing and how it limits the answer'))),
  guarantee_note: z.string().describe(ka('one short sentence under the guarantee answer')),
  doll_note: z.string().describe(ka('one short sentence under the doll answer')),
  recommendation: z.string().describe(ka('the overall recommendation, one or two short sentences')),
});
export type FirstAnswer = z.infer<typeof FirstAnswerSchema>;

export const PhotoAnswerSchema = z.object({
  findings: z.array(
    z.object({
      part: z.string().describe(ka('the component, as a body shop names it, e.g. წინა ბამპერი')),
      part_code: z.string().describe('UPPER_SNAKE_CASE, e.g. FRONT_BUMPER_COVER'),
      damage: z.enum(DAMAGE_TYPES),
      severity: z.enum(SEVERITIES),
      operation: z.enum(OPERATIONS),
      confidence: z.number().min(0).max(1),
      evidence: z.string().describe(ka('what in the photo shows it')),
      photo_index: z.number().int().describe('0-based index of the clearest photo'),
      box: boxField,
    }),
  ),
  restoration_signs: z
    .array(
      z.object({
        location: z.string().describe(ka('where, e.g. მარჯვენა წინა კარი')),
        sign: z.string().describe(ka('what, e.g. საღებავის ფერი განსხვავდება')),
        confidence: z.number().min(0).max(1),
        photo_index: z.number().int().describe('0-based index of the photo that shows it best'),
        box: boxField,
      }),
    )
    .describe('Signs of an earlier repair'),
  views_missing: z.array(z.string().describe(ka('an angle the photos do not show'))),
  looks_restored: z.object({
    triggered: z.boolean(),
    evidence: z.string().describe(ka('why')),
  }),
  final_verdict: z.enum(VERDICTS),
  verdict_changed_reason: z.string().describe(ka('why the verdict changed; empty when it did not')),
  overall_condition: z.string().describe(ka('one sentence')),
  guarantee_note: z.string().describe(ka('one short sentence under the final guarantee answer')),
  doll_note: z.string().describe(ka('one short sentence under the final doll answer')),
  recommendation: z.string().describe(ka('the final overall recommendation, one or two short sentences')),
});
export type PhotoAnswer = z.infer<typeof PhotoAnswerSchema>;
